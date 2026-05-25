"""
Hybrid Retriever with Cross-Encoder Reranking — CRMP RAG Pipeline
===================================================================

Orchestrates the full retrieval pipeline:

    Query → [Semantic Search (FAISS)] → top-N candidates
          → [Keyword Search (BM25)]   → top-N candidates
          → Reciprocal score fusion
          → [Cross-Encoder Reranking]  → top-K final results

Why Hybrid Retrieval?
----------------------
No single retrieval method is universally best:

| Method     | Strengths                          | Weaknesses                         |
|------------|------------------------------------|------------------------------------|
| Semantic   | Paraphrase, conceptual matching    | Misses exact terms (CRISPR-Cas9)   |
| Keyword    | Exact term matching, abbreviations | Misses synonyms, paraphrases       |
| **Hybrid** | **Best of both**                   | Slightly more compute (negligible) |

Empirical evidence (Karpukhin et al., 2020; Ma et al., 2021) consistently shows
hybrid retrieval outperforms either method alone by 5-15% on passage retrieval
benchmarks, especially on domain-specific corpora like academic papers where
both exact terminology and conceptual understanding matter.

Score Fusion Strategy
----------------------
We use weighted linear combination:
    final_score = α * semantic_score + (1 - α) * keyword_score

With α = 0.7 (semantic-heavy) because:
1. Academic queries are often conceptual ("How does X affect Y?")
2. Semantic scores from BGE are well-calibrated on academic text
3. BM25 catches the 20-30% of queries that need exact term matching

Cross-Encoder Reranking
------------------------
Bi-encoders (BGE) encode query and document independently — fast but approximate
because they can't model fine-grained query-document interactions.

Cross-encoders process (query, document) pairs through full Transformer attention,
enabling token-level interaction. This gives dramatically better relevance
estimation but is 100x slower (can't be pre-computed).

The standard architecture is:
1. Bi-encoder retrieves top 20-50 candidates (fast, approximate)
2. Cross-encoder reranks only those candidates (slow, accurate)

This gives us the accuracy of cross-encoders at the speed of bi-encoders.

Model: cross-encoder/ms-marco-MiniLM-L-6-v2 (22M params, ~5ms per pair on CPU)
"""

import logging
from typing import Dict, List, Optional, Tuple
import numpy as np

logger = logging.getLogger(__name__)


class HybridRetriever:
    """
    Hybrid retrieval pipeline combining semantic and keyword search
    with optional cross-encoder reranking.

    Args:
        vector_store: VectorStore instance for semantic search.
        bm25_retriever: BM25Retriever instance for keyword search.
        embedding_service: EmbeddingService instance for query encoding.
        semantic_weight: Weight for semantic scores in fusion (default: 0.7).
        keyword_weight: Weight for keyword scores in fusion (default: 0.3).
        use_reranker: Whether to apply cross-encoder reranking.
        reranker_model: HuggingFace model ID for the cross-encoder.
    """

    def __init__(
        self,
        vector_store,
        bm25_retriever,
        embedding_service,
        semantic_weight: float = 0.7,
        keyword_weight: float = 0.3,
        use_reranker: bool = True,
        reranker_model: str = "cross-encoder/ms-marco-MiniLM-L-6-v2",
    ):
        self.vector_store = vector_store
        self.bm25_retriever = bm25_retriever
        self.embedding_service = embedding_service
        self.semantic_weight = semantic_weight
        self.keyword_weight = keyword_weight
        self.use_reranker = use_reranker
        self.reranker_model_name = reranker_model

        # Lazy-loaded cross-encoder (saves ~2s on startup if not used)
        self._reranker = None

    def _get_reranker(self):
        """
        Lazy-loads the cross-encoder model on first use.

        Why lazy loading?
        - The cross-encoder adds ~200MB memory and ~2s load time
        - Not all queries need reranking (simple keyword queries don't benefit)
        - Keeps FastAPI startup fast (<3s)
        """
        if self._reranker is None:
            try:
                from sentence_transformers import CrossEncoder
                logger.info(f"Loading cross-encoder: {self.reranker_model_name}")
                self._reranker = CrossEncoder(self.reranker_model_name)
                logger.info(f"✅ Cross-encoder loaded: {self.reranker_model_name}")
            except Exception as e:
                logger.warning(f"Failed to load cross-encoder: {e}. Reranking disabled.")
                self.use_reranker = False
                self._reranker = None
        return self._reranker

    def retrieve(
        self,
        query: str,
        top_k: int = 5,
        initial_candidates: int = 20,
        doc_ids: Optional[List[str]] = None,
        expanded_queries: Optional[List[str]] = None,
    ) -> List[Dict]:
        """
        Full hybrid retrieval pipeline with Multi-Query, Compression, and MMR.

        Pipeline stages:
        1. Multi-Query semantic + keyword retrieval → union candidate pool
        2. Score fusion → merged ranked list
        3. Cross-Encoder reranking → top candidates
        4. Context Compression → drop irrelevant chunks
        5. MMR Diversity Selection → final top_k results

        Args:
            query: Original user query.
            top_k: Number of final results to return.
            initial_candidates: Number of candidates from each retrieval method per query.
            doc_ids: Optional filter — only return chunks from these documents.
            expanded_queries: Optional list of query variations from query expansion.

        Returns:
            List of result dicts with keys:
            - text, document_id, filename, page_number, chunk_index
            - semantic_score, keyword_score, fused_score, final_score
        """
        if not query.strip():
            return []

        queries = expanded_queries if expanded_queries else [query]
        candidates: Dict[str, Dict] = {}

        # ── Stage 1 & 2: Search across all query variations and build union pool ──
        for q in queries:
            # Semantic search (FAISS)
            query_vec = self.embedding_service.embed_query(q)
            semantic_results = self.vector_store.search(query_vec, top_k=initial_candidates)

            # Keyword search (BM25)
            keyword_results = self.bm25_retriever.search(q, top_k=initial_candidates)

            for meta, score in semantic_results:
                key = f"{meta.get('document_id', '')}_{meta.get('chunk_index', 0)}"
                if key not in candidates:
                    candidates[key] = {
                        **meta,
                        "semantic_score": 0.0,
                        "keyword_score": 0.0,
                    }
                # Cosine similarity from FAISS is in [-1, 1]; normalize to [0, 1]
                normalized_score = max(0.0, (score + 1.0) / 2.0)
                # Keep the maximum similarity across all queries
                candidates[key]["semantic_score"] = max(candidates[key]["semantic_score"], normalized_score)

            for meta, score in keyword_results:
                key = f"{meta.get('document_id', '')}_{meta.get('chunk_index', 0)}"
                if key not in candidates:
                    candidates[key] = {
                        **meta,
                        "semantic_score": 0.0,
                        "keyword_score": 0.0,
                    }
                # Keep the maximum keyword score across all queries
                candidates[key]["keyword_score"] = max(candidates[key]["keyword_score"], score)

        # ── Stage 3: Score Fusion ──
        for cand in candidates.values():
            cand["fused_score"] = (
                self.semantic_weight * cand["semantic_score"]
                + self.keyword_weight * cand["keyword_score"]
            )

        # Filter by document IDs if specified
        if doc_ids:
            doc_id_set = set(doc_ids)
            candidates = {
                k: v for k, v in candidates.items()
                if v.get("document_id") in doc_id_set
            }

        # Sort by fused score
        ranked = sorted(candidates.values(), key=lambda x: x["fused_score"], reverse=True)

        # ── Stage 4: Cross-encoder reranking ──
        if self.use_reranker and len(ranked) > 1:
            # We rerank against the ORIGINAL exact query the user typed
            ranked = self._rerank(query, ranked, top_k=initial_candidates)
        else:
            for r in ranked:
                r["final_score"] = r["fused_score"]
            ranked = ranked[:initial_candidates]

        # ── Stage 5: Context Compression (Drop low-scoring irrelevant noise) ──
        compressed = []
        for c in ranked:
            if "reranker_score" in c:
                # ms-marco MiniLM scores < -4.0 are highly irrelevant garbage
                if c["reranker_score"] >= -4.0:
                    compressed.append(c)
            else:
                if c.get("fused_score", 0.0) >= 0.05:
                    compressed.append(c)

        # Fallback to keep at least some results if everything was filtered
        if not compressed and ranked:
            compressed = ranked[:2]

        # ── Stage 6: Maximal Marginal Relevance (MMR) for diversity ──
        final_results = self._apply_mmr(query, compressed, top_k=top_k)

        return final_results

    def _rerank(self, query: str, candidates: List[Dict], top_k: int) -> List[Dict]:
        """Reranks candidates using a cross-encoder model."""
        reranker = self._get_reranker()
        if reranker is None:
            for c in candidates:
                c["final_score"] = c["fused_score"]
            return candidates[:top_k]

        try:
            pairs = [(query, cand.get("text", "")) for cand in candidates]
            rerank_scores = reranker.predict(pairs)

            for cand, score in zip(candidates, rerank_scores):
                cand["reranker_score"] = float(score)
                # 60% reranker + 40% retrieval fused score
                cand["final_score"] = 0.6 * float(score) + 0.4 * cand["fused_score"]

            candidates.sort(key=lambda x: x["final_score"], reverse=True)
            logger.debug(f"Reranked {len(candidates)} candidates → returning top {top_k}")
        except Exception as e:
            logger.warning(f"Reranking failed: {e}. Using fused scores.")
            for c in candidates:
                c["final_score"] = c["fused_score"]

        return candidates[:top_k]

    def _apply_mmr(
        self,
        query: str,
        candidates: List[Dict],
        top_k: int,
        lambda_param: float = 0.5,
    ) -> List[Dict]:
        """
        Applies Maximal Marginal Relevance (MMR) to select diverse candidates.
        Balances query relevance and document redundancy.
        """
        if not candidates or len(candidates) <= 1:
            return candidates[:top_k]

        # 1. Generate embeddings to calculate similarity
        query_vec = self.embedding_service.embed_query(query).reshape(-1)
        texts = [c.get("text", "") for c in candidates]
        doc_vecs = self.embedding_service.embed_documents(texts)

        selected_indices = [0]  # Start with the highest relevance chunk
        unselected_indices = list(range(1, len(candidates)))

        while len(selected_indices) < min(top_k, len(candidates)):
            best_mmr = -float("inf")
            best_idx = -1

            for idx in unselected_indices:
                # Similarity to query (relevance)
                relevance = np.dot(query_vec, doc_vecs[idx])

                # Max similarity to already selected chunks (redundancy)
                redundancy = max(np.dot(doc_vecs[idx], doc_vecs[sel]) for sel in selected_indices)

                # MMR formulation
                mmr_score = lambda_param * relevance - (1 - lambda_param) * redundancy

                if mmr_score > best_mmr:
                    best_mmr = mmr_score
                    best_idx = idx

            if best_idx == -1:
                break

            selected_indices.append(best_idx)
            unselected_indices.remove(best_idx)

        return [candidates[i] for i in selected_indices]
