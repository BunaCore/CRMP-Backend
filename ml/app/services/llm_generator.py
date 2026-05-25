import os
import logging
import httpx
import time
from typing import List, Optional

logger = logging.getLogger(__name__)

# Simple helper to load environment variables from the root .env file
def _load_env():
    # Try multiple relative paths to find the .env file
    paths = ["../.env", ".env", "../../.env", "../../../.env"]
    for p in paths:
        if os.path.exists(p):
            try:
                with open(p, "r", encoding="utf-8") as f:
                    for line in f:
                        line = line.strip()
                        if line and not line.startswith("#") and "=" in line:
                            parts = line.split("=", 1)
                            k = parts[0].strip()
                            v = parts[1].strip()
                            # Strip quotes if present
                            if (v.startswith('"') and v.endswith('"')) or (v.startswith("'") and v.endswith("'")):
                                v = v[1:-1]
                            os.environ[k] = v
                logger.info(f"Loaded environment variables from {p}")
                return
            except Exception as e:
                logger.warning(f"Failed to read env file at {p}: {e}")

_load_env()

class LLMGenerator:
    """
    LLM Generator for CRMP RAG system.
    Supports Google Gemini (default, high accuracy cloud generation) and
    Ollama / Llama 3.2 1B (local fallback/privacy generation).
    """

    def __init__(self):
        self.gemini_api_key = os.environ.get("GEMINI_API_KEY")
        self.gemini_model = os.environ.get("GEMINI_MODEL", "")  # Configurable model name
        self.ollama_url = os.environ.get("OLLAMA_URL", "http://localhost:11434")
        self.ollama_model = "crmp-assistant" # Fallback to crmp-assistant or llama3.2:1b
        self.gemini_cooldown_until = 0.0  # Cool-off timestamp to avoid spamming Gemini on 429
        logger.info(f"LLMGenerator initialized (Gemini Key configured: {bool(self.gemini_api_key)}, Model: {self.gemini_model or 'Auto-detect'}, Ollama: {self.ollama_url})")

    def generate(self, prompt: str, system_instruction: Optional[str] = None) -> str:
        """
        Generates text based on the prompt, preferring Gemini, falling back to Ollama.
        """
        # 1. Try Gemini if API key is configured and not in cool-off
        current_time = time.time()
        if self.gemini_api_key:
            if current_time < self.gemini_cooldown_until:
                logger.warning(f"Gemini API is cooling off due to rate limits. Remaining: {int(self.gemini_cooldown_until - current_time)}s. Skipping to Ollama...")
            else:
                # Models to try if not explicitly locked in env
                model_candidates = [self.gemini_model] if self.gemini_model else [
                    "gemini-2.0-flash",
                    "gemini-1.5-flash",
                    "gemini-flash-latest",
                    "gemini-2.5-flash",
                    "gemini-3.5-flash",
                    "gemini-pro"
                ]
                
                for model in model_candidates:
                    if not model:
                        continue
                    try:
                        logger.info(f"Attempting cloud generation with Gemini model: {model}...")
                        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={self.gemini_api_key}"
                        
                        contents = [{"parts": [{"text": prompt}]}]
                        payload = {
                            "contents": contents
                        }
                        if system_instruction:
                            payload["systemInstruction"] = {
                                "parts": [{"text": system_instruction}]
                            }

                        with httpx.Client(timeout=15.0) as client:
                            response = client.post(url, json=payload)
                            response.raise_for_status()
                            res_json = response.json()
                            
                            text = res_json["candidates"][0]["content"]["parts"][0]["text"]
                            logger.info(f"✅ Gemini cloud generation successful with model '{model}'!")
                            
                            # Cache the successful model to avoid future 404 trial loops
                            self.gemini_model = model
                            return text.strip()
                    except httpx.HTTPStatusError as hse:
                        # If it's a 429 Too Many Requests, trigger the cool-off period and break
                        if hse.response.status_code == 429:
                            self.gemini_cooldown_until = time.time() + 60.0  # Cool off for 60 seconds
                            logger.error(f"Gemini returned 429 (Rate Limit Exceeded). Initiating 60s cooldown.")
                            break
                        # If it's a 404 client error, try the next model candidate
                        elif hse.response.status_code == 404:
                            logger.warning(f"Gemini model '{model}' not found (404). Trying next candidate...")
                            continue
                        else:
                            logger.error(f"Gemini generation error for model '{model}': {hse}")
                            break
                    except Exception as e:
                        logger.error(f"Gemini generation failed for model '{model}': {e}")
                        break
                
                logger.error("All Gemini model candidates failed or returned 404/429. Falling back to Ollama...")

        # 2. Try Ollama local generation
        try:
            logger.info(f"Attempting local generation with Ollama ({self.ollama_model})...")
            url = f"{self.ollama_url}/api/generate"
            
            full_prompt = prompt
            if system_instruction:
                full_prompt = f"System Instructions:\n{system_instruction}\n\nUser Question:\n{prompt}"

            payload = {
                "model": self.ollama_model,
                "prompt": full_prompt,
                "stream": False,
                "options": {
                    "temperature": 0.1,
                    "num_ctx": 4096
                }
            }
            
            # Increased timeout to 90.0 seconds to accommodate local model loading times
            with httpx.Client(timeout=90.0) as client:
                response = client.post(url, json=payload)
                if response.status_code == 404:
                    logger.warning(f"Ollama model {self.ollama_model} not found (404). Trying llama3.2:1b...")
                    payload["model"] = "llama3.2:1b"
                    response = client.post(url, json=payload)
                
                if response.status_code == 404:
                    logger.warning("Ollama model llama3.2:1b not found. Trying llama3.2...")
                    payload["model"] = "llama3.2"
                    response = client.post(url, json=payload)
                    
                response.raise_for_status()
                res_json = response.json()
                text = res_json["response"]
                logger.info("✅ Ollama local generation successful!")
                return text.strip()
        except Exception as e:
            logger.error(f"Ollama generation failed: {e}")
            
        raise Exception("Both Gemini cloud and Ollama local generation failed.")

    def expand_query(self, query: str) -> List[str]:
        """
        Expands the user query into 2 different variations to capture synonyms
        and different search angles.
        Small local models (llama3.2:1b) can echo system instructions in their output.
        This method strictly validates each output line before using it.
        """
        # Keep the prompt simple and direct — small models struggle with complex instructions
        prompt = (
            f"Write 2 short search query variations for: \"{query}\"\n"
            f"Rules: Output only the queries, one per line, no numbers, no explanations.\n"
            f"Queries:"
        )

        # Forbidden phrases that indicate the model echoed system instructions
        FORBIDDEN_FRAGMENTS = [
            "system instruction", "search variation", "output only",
            "rewrite", "user has asked", "diverse", "synonyms",
            "alternate", "no number", "one per line", "rules:", "queries:"
        ]

        try:
            expanded_text = self.generate(prompt)
            lines = [line.strip() for line in expanded_text.split("\n") if line.strip()]
            queries = [query]

            for line in lines:
                # Strip leading list markers
                clean_line = line.lstrip("-*•123456789. ").strip()

                # Skip empty or duplicates
                if not clean_line or clean_line.lower() == query.lower():
                    continue

                # Skip lines that are too long (>120 chars) — real query rewrites are short
                if len(clean_line) > 120:
                    continue

                # Skip lines that contain forbidden system-level fragments
                lower = clean_line.lower()
                if any(frag in lower for frag in FORBIDDEN_FRAGMENTS):
                    logger.debug(f"Filtered garbage from query expansion: '{clean_line[:60]}...'")
                    continue

                if clean_line not in queries:
                    queries.append(clean_line)

            logger.info(f"Query expansion: '{query}' -> {queries}")
            return queries[:3]
        except Exception as e:
            logger.warning(f"Query expansion failed: {e}")
            return [query]
