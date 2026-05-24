# Examiner Questions: Architecture & Implementation Responses

## Overview

This document provides detailed responses to 5 key questions raised by project examiners regarding system complexity, role definitions, algorithms, financing models, and examiner workflows.

---

## Question 1: Why does the use case appear complex and potentially conflicting in some parts?

### Answer

The system's apparent complexity stems from supporting **three distinct institutional research pathways** simultaneously, each with different governance requirements:

#### A. Postgraduate Research (4-step workflow)

- **Department Initial Review** (DGC_MEMBER): Proposal screening, advisor assignment, evaluator selection
- **Peer Evaluator Review** (EVALUATOR, parallel): Technical evaluation with feedback forms
- **College Office Review** (ADRPM): Institutional administrative verification
- **PG Dean Final Approval** (PG_OFFICE): Legal/compliance sign-off

#### B. Undergraduate Research (1-step workflow)

- **Coordinator Screening** (COORDINATOR): Plagiarism check, feasibility review, advisor assignment, direct final approval

#### C. Funded Research (3-step workflow)

- **RAD Pre-screening**: Administrative validity
- **Finance Review** (FINANCE): Budget integrity verification
- **VP Research Final Approval** (VPRTT): Authorization

#### Why This Appears "Complex"

1. **Different Stakeholder Requirements**: Each degree level has different institutional requirements
   - Postgrad requires extensive peer review (multi-month approval)
   - Undergrad requires rapid turnaround (weeks)
   - Funded projects require finance approval before research commencement

2. **Parallel vs Sequential Steps**: The system supports both
   - Peer evaluators work **in parallel** (independent reviews)
   - Approval gates work **sequentially** (strict order)
   - This creates a DAG (Directed Acyclic Graph) workflow, not a simple linear pipeline

3. **Role Overlap During Execution**
   - DGC_MEMBER can assign advisors AND approve proposals
   - EVALUATOR conducts peer review but doesn't gate approval (DGC_MEMBER decides)
   - COORDINATOR has broad authority (UG screening + approval in one role)

#### Resolution Through "Step-Gate" Architecture

Rather than conflicting, these workflows are **harmonized through a configurable Step-Gate system** where:

```typescript
// From routing_rules table
{
  degree_level: "PG",
  step_order: 1,
  approver_role: "DGC_MEMBER",
  is_parallel: false
},
{
  degree_level: "PG",
  step_order: 2,
  approver_role: "EVALUATOR",
  is_parallel: true  // ← Multiple evaluators work simultaneously
},
{
  degree_level: "PG",
  step_order: 3,
  approver_role: "ADRPM",
  is_parallel: false
},
{
  degree_level: "PG",
  step_order: 4,
  approver_role: "PG_OFFICE",
  is_parallel: false
}
```

**Key invariants preserved** (see [workflow-overview.md](workflow-overview.md)):

- At most one active step per proposal
- Active step must have decision = 'Pending'
- Proposal status is derived from step state, never direct-edited
- Transitions are atomic and fully audited

This ensures that despite supporting 3+ distinct workflows, **no ambiguity exists about who decides next and when**.

---

## Question 2: What is the distinction between Examiner and Evaluator roles within the platform?

### Answer

**Short Answer**: There is **no "Examiner" role in the current system**. The platform uses the **EVALUATOR role**, which covers peer review and technical evaluation functions.

### Current Role Hierarchy

The system defines these research-focused roles (see [role.enum.ts](../src/access-control/role.enum.ts)):

| Role                | Scope      | Key Responsibilities                                                      |
| ------------------- | ---------- | ------------------------------------------------------------------------- |
| **STUDENT**         | Global     | Create proposals, manage project team members, view budgets               |
| **FACULTY**         | Global     | Create proposals, view evaluations, create/update projects                |
| **ADVISOR**         | Global     | Request revisions on proposals, view evaluations, create/manage projects  |
| **EVALUATOR**       | Global     | Submit technical evaluations, read proposals, manage projects             |
| **COORDINATOR**     | Department | Assign advisors/evaluators, approve/reject proposals, schedule defenses   |
| **DGC_MEMBER**      | Department | Approve proposals, assign advisors, manage evaluations, schedule defenses |
| **ADRPM**           | College    | Review proposals, approve/reject, export reports                          |
| **PG_OFFICE**       | Global     | Final approval authority for postgrad proposals                           |
| **RAD**             | Global     | Pre-screen funded project proposals                                       |
| **FINANCE**         | Global     | Review budgets, manage disbursement                                       |
| **VPRTT**           | Global     | Final approval for funded/strategic research                              |
| **AC_MEMBER**       | Global     | Academic Council member (reserved)                                        |
| **EXTERNAL_EXPERT** | Global     | External advisors/evaluators with limited access                          |
| **SYSTEM_ADMIN**    | Global     | System configuration and user management                                  |

### EVALUATOR Role Details

**Primary Use Case**: Peer review of postgraduate proposals

**Permissions** (see [role-permissions.ts](../src/access-control/role-permissions.ts)):

```typescript
[Role.EVALUATOR]: [
  Permission.PROPOSAL_READ,           // Read assigned proposals
  Permission.EVALUATION_SUBMIT,        // Submit technical feedback
  Permission.EVALUATION_READ,          // View other evaluations
  Permission.PROJECT_CREATE,           // Create projects (if needed)
  Permission.PROJECT_READ,             // View project details
  Permission.PROJECT_UPDATE,
  Permission.PROJECT_DELETE,
  Permission.ADMIN_VIEW                // Dashboard access
]
```

**Workflow Integration**:

1. COORDINATOR or DGC_MEMBER assigns multiple EVALUATOR users to a proposal
2. Evaluators submit independent technical reviews (step marked `is_parallel: true`)
3. System collects all evaluation feedback
4. DGC_MEMBER reviews feedback and decides: Approve/Reject/Request Revision
5. Decision advances workflow to next step (College Office review)

### Why "Examiner" May Have Been Mentioned

If examiners were referenced in initial discussions, they likely refer to:

1. **Defense Examination Committee** (Post-Approval Phase)
   - After proposal is approved, students conduct "viva" (oral defense)
   - Examination committee includes: Advisor, Internal Examiner, External Examiner
   - This phase is **post-approval** and currently not fully modeled in proposal workflow
   - Would require additional roles like `INTERNAL_EXAMINER`, `EXTERNAL_EXAMINER`

2. **External Evaluators** (Current Capability)
   - The system supports `EXTERNAL_EXPERT` role for invited external advisors/evaluators
   - Can be assigned via `PROPOSAL_ASSIGN_EVALUATOR` permission (COORDINATOR has this)

### Recommendation: Future Enhancement

To properly support **Examination Committees**, consider:

1. Adding explicit roles: `INTERNAL_EXAMINER`, `EXTERNAL_EXAMINER`
2. Creating new workflow phase post-approval: "Defense Preparation"
3. Modeling examination feedback and viva scheduling
4. Integrating compensation tracking for external examiners

---

## Question 3: Which recommendation algorithm is planned for implementation in the system?

### Answer

**Current Status**: No recommendation algorithm is currently implemented. The system focuses on **structured workflow automation** rather than intelligent matching.

### What Exists Today

The system performs **rule-based role assignment**:

- COORDINATOR manually assigns advisors to proposals
- COORDINATOR manually selects evaluators from department list
- No algorithmic matching or ranking

### AI/ML Infrastructure

The codebase includes an `/src/ai/` module (see directory structure) suggesting future AI capabilities:

```
src/ai/
  ├── ai.controller.ts
  ├── ai.service.ts
  ├── dto/
  ├── handlers/
  ├── prompts/
  └── providers/
```

However, this currently appears to be **infrastructure** rather than active recommendation logic.

### Potential Algorithms (Design Phase)

If a recommendation algorithm were planned, likely candidates based on research management context:

#### 1. **Expertise-Based Matching** (Content-Based)

- Match advisor/evaluator expertise keywords to proposal research area
- Input: `[proposal_keywords, proposal_abstract]`
- Output: Ranked list of qualified reviewers
- Status: Not implemented

#### 2. **Workload Balancing** (Heuristic)

- Assign evaluators with minimum current workload
- Prevents overloading individual reviewers
- Input: `[evaluator_id, current_proposal_count]`
- Output: Least-loaded qualified reviewer
- Status: Not implemented

#### 3. **Collaboration History** (Collaborative Filtering)

- Recommend advisors who previously worked with this student
- Input: `[student_id, proposal_discipline]`
- Output: Suggested advisors sorted by prior collaboration
- Status: Not implemented

### Current Recommendation Workflow

Instead of algorithmic recommendations, the system uses **human-driven assignment**:

```
1. Proposal submitted → Under_Review
2. DGC_MEMBER reviews proposal
3. DGC_MEMBER opens "Assign Evaluators" interface
4. System displays list of all EVALUATOR-role users in department
5. DGC_MEMBER manually selects 2-3 suitable evaluators
6. Evaluators receive notification of assignment
7. Each evaluator submits independent technical feedback
```

### Recommendation for Implementation

To add intelligent recommendation, consider:

1. **Phase 1 - Keyword Matching** (Low effort)
   - Extract keywords from proposal abstract
   - Match against evaluator profiles and publication topics
   - Rank by match quality
   - Display ranked suggestions (human still decides)

2. **Phase 2 - Learning-Based** (Medium effort)
   - Track which evaluator-proposal pairs resulted in quality feedback
   - Use historical data to suggest good matches
   - Implement using simple collaborative filtering

3. **Phase 3 - ML Pipeline** (High effort)
   - Integrate with LLM API (e.g., OpenAI GPT) for semantic matching
   - Use embeddings of proposals and reviewer profiles
   - Implement vector search for similarity ranking

---

## Question 4: Why does the platform not support privately financed projects or reports? Does this limitation complicate the workflow?

### Answer

### Current Financing Model

The system supports **institutional funding only** through:

1. **Government Research Grants** (via RAD/Finance)
   - Applied through formal approval workflow
   - Budget reviewed for institutional constraints
   - Funds disbursed through university finance system

2. **Departmental Research Funds**
   - Allocated through COORDINATOR
   - Managed within departmental budget ceiling
   - Tracked in budget_installments table

3. **Completely Unfunded Projects**
   - Still require approval (institutional oversight)
   - No budget allocation
   - Status: Permitted

**Private funding is NOT supported** (no mechanism exists in database schema).

### Why This Design Decision

#### Reason 1: Institutional Oversight Requirements

Academic institutions require control over research activities for:

- Compliance with research ethics guidelines
- Conflict-of-interest disclosure
- Intellectual property ownership
- Regulatory compliance (export controls, dual-use research)

Private funding can obscure these oversight requirements, so institutional policy may require blocking it.

#### Reason 2: Simplified Budget Tracking

The system assumes all funds flow through institutional channels:

- Finance office approves all disbursements
- Payment authority is centralized
- Audit trail is complete

Private external funding would require:

- Alternative payment paths (external accounts)
- Third-party compliance verification
- Separate budget coding
- Complex audit reconciliation

#### Reason 3: Academic Integrity

Private funding creates incentives that may conflict with academic independence:

- Sponsors may influence research direction
- Results may be unpublishable without funder approval
- Institutional governance prefers transparent funding

### Does This Complicate the Workflow?

**Answer**: No, because workflow is **designed specifically around institutional funding**.

**Evidence**:

1. Approval steps include FINANCE and RAD roles - appropriate for institutional funds
2. Budget installments tied to degree level - institutional policy
3. Finance approval gates fund availability - institutional control
4. Completely unfunded projects permitted - acknowledges basic research

**Workflow Impact**:

- A student wanting private funding would need to:
  1. Create project with "Unfunded" designation
  2. Obtain external funding independently (outside system)
  3. Notify institution of funding source (compliance)
  4. Continue project execution normally

This is administratively simple because the system doesn't try to model private funding - it acknowledges it exists but handles it outside the platform.

### Potential Future Enhancement

If private funding support became a requirement:

1. **Add `funding_source` field** (Private, Institutional, Mixed)
2. **Create PII/Compliance Step**
   - Before approval, collect: Funder name, contract terms, conflict-of-interest declaration
   - Route to Compliance Officer for review
3. **Separate Budget Tracking**
   - Create parallel budget table for private funds
   - Track separately for audit purposes
4. **Finance Verification**
   - Finance office verifies funding before disbursement (same as now)
   - But uses external account codes for private funds

**Estimated Complexity**: Medium (new step, new table, modified budget logic)
**Timeline**: 2-3 weeks development + testing

---

## Question 5: Since external examiners are assigned by the postgraduate office and receive payment, does the platform handle this assignment and compensation process?

### Answer

**Current Status**: The platform does **NOT** currently handle external examiner assignment or compensation. These functions appear to be **completely external to the system**.

### What Currently Exists

#### 1. External Expert Role (Placeholder)

```typescript
// From role.enum.ts
EXTERNAL_EXPERT = 'EXTERNAL_EXPERT', // For invited external advisors/evaluators
```

- **Defined but not integrated into workflows**
- No endpoints to assign EXTERNAL_EXPERT to proposals
- No compensation tracking
- No payment scheduling

#### 2. Evaluator Role (Institutional Only)

Current peer review uses only internal EVALUATOR role:

```
DGC_MEMBER assigns → Internal EVALUATOR users → Submit feedback
```

External evaluation is not integrated into this flow.

### What's Missing

| Function                     | Current Status          | Required For Examiners                |
| ---------------------------- | ----------------------- | ------------------------------------- |
| Examiner assignment          | Manual (outside system) | ✓ Need automated assignment           |
| Examiner notification        | Email (outside system)  | ✓ Need integrated notifications       |
| Examiner feedback collection | Offline forms           | ✓ Need structured feedback submission |
| Compensation tracking        | Manual spreadsheet      | ✓ Need compensation records           |
| Payment processing           | Outside system          | ✓ Need integration with HR/Finance    |
| Approval authority           | None defined            | ✓ Need examiner decision rights       |

### External Examiner Workflow (Current Real-World Process)

Based on academic institution norms:

```
1. Proposal Approved by Internal Process
   └─ DGC/PG_OFFICE marks proposal "Approved"

2. **Manual Process - Outside System**
   └─ PG Office Coordinator:
      - Contacts 2-3 external examiners
      - Sends proposal document via email
      - Requests examination report by deadline
      - Negotiates examination fee
      - Prepares contract/compensation form

3. **External Examiner Review**
   └─ Examiner:
      - Reads proposal
      - Submits written report to PG Office via email
      - Invoice submitted separately

4. **Finance Processing - Outside System**
   └─ Finance Department:
      - Verifies invoice against contract
      - Processes payment via bank transfer
      - Records in HR/Payroll system

5. **Defense Preparation**
   └─ Student notified of examiner names
   └─ Defense date scheduled
```

**Current System Role**: NONE - everything is outside CRMP platform

### Recommended Implementation Roadmap

#### Phase 1: Examiner Tracking (1-2 weeks)

```typescript
// New table: external_examiners
CREATE TABLE external_examiners (
  id UUID PRIMARY KEY,
  proposal_id UUID FOREIGN KEY,
  name VARCHAR,
  email VARCHAR,
  institution VARCHAR,
  expertise TEXT,
  contact_method ENUM('email', 'phone'),
  assigned_by UUID FOREIGN KEY (user_id),
  assigned_date TIMESTAMP,
  report_deadline DATE,
  compensation_amount DECIMAL,
  compensation_currency ENUM('USD', 'EUR', 'etc'),
  status ENUM('invited', 'accepted', 'submitted', 'paid', 'rejected')
);

// New table: examiner_reports
CREATE TABLE examiner_reports (
  id UUID PRIMARY KEY,
  examiner_id UUID,
  proposal_id UUID,
  report_text TEXT,
  recommendation ENUM('strong_accept', 'accept', 'minor_revisions', 'major_revisions', 'reject'),
  submitted_at TIMESTAMP,
  file_attachment_id UUID
);
```

#### Phase 2: Examiner Portal (2-3 weeks)

- Invite endpoint: `/examiners/invite` → Generate unique token
- Login page for external examiners (tokenized access)
- Report submission form with structured feedback
- Status tracking dashboard

#### Phase 3: Compensation Management (1-2 weeks)

- Compensation record creation
- Integration with Finance module
- Payment approval workflow
- Invoice upload and verification
- Integration with HR for payment processing

#### Phase 4: Defense Scheduling (2-3 weeks)

- Schedule defense date
- Notify internal/external examiners
- Coordinate with student
- Track attendance

**Total Estimated Effort**: 8-12 weeks development + QA

### Integration Points Needed

1. **Email Service Integration**
   - Already exists (mail module)
   - Extend with examiner invitation templates

2. **User Management**
   - Create EXTERNAL_EXPERT accounts for examiners
   - Support temporary/project-scoped access

3. **Finance Module**
   - Create compensation line items
   - Submit for approval
   - Track payments

4. **Notification System**
   - Notify examiners of assignments
   - Remind of deadlines
   - Confirm report receipt

5. **Real-time Collaboration**
   - Optional: Allow examiners to view proposal document (via y-websocket)
   - Optional: Secure annotation of proposals

### Immediate Next Steps

1. Clarify with PG Office: Current manual process and pain points
2. Define examiner compensation rates and approval authority
3. Create database schema for examiner tracking
4. Implement Phase 1 (tracking) to move offline process partially online
5. Plan Phase 2-4 based on institutional priorities

---

## Summary: Architecture Overview

The system is **designed for structured institutional research workflows**, not individual/private research. This explains:

1. **Complexity** (Q1) - Multiple degree pathways require flexible step-gate architecture
2. **Roles** (Q2) - EVALUATOR (not Examiner) handles peer review; Examiners are future enhancement
3. **Algorithms** (Q3) - Not implemented; manual assignment currently; AI infrastructure exists
4. **Financing** (Q4) - Institutional funding by design; private funding adds scope
5. **Examiner Process** (Q5) - Currently manual outside system; requires integration roadmap

**Key Strength**: Clean separation of concerns allows phased enhancement without disrupting core approval workflow.

---

## References

- [workflow-overview.md](workflow-overview.md) - State machine definition
- [proposal-execution.md](proposal-execution.md) - Runtime behavior
- [data-model.md](data-model.md) - Database schema relationships
- [../src/access-control/role.enum.ts](../src/access-control/role.enum.ts) - Role definitions
- [../src/access-control/role-permissions.ts](../src/access-control/role-permissions.ts) - Permission mapping
- [../PROPOSAL_WORKFLOW.md](../PROPOSAL_WORKFLOW.md) - Step-gate architecture details

---

**Document Version**: 1.0  
**Last Updated**: 2026-04-20  
**Author**: System Architecture Team
