# Verifiable Acceptance for Human and AI Agent Work

**ProofTask** · White paper · Edition 1.0 · 22 December 2026

Published by ProofTask. ProofTask is operated by Human Judgment Technology Services Limited, Hong Kong.

[Download PDF](verifiable-acceptance.pdf) · [Technical guide](https://prooftask.com/developers/verifiable-acceptance) · [Reproduce the example](https://github.com/cognitive-emergence/prooftask-integrations/tree/2a8222515341962cdc6e286dee24f3ecc39b5682/n8n/examples/client-signoff)

## What does an approval cover?

A buyer approves a delivery. The next day, the supplier replaces the file at the same link. The approval is genuine. Does it cover the new file?

**In this framework, an approval covers the delivery identified in the decision under the terms that applied at the time.** A shared link, a matching filename or a passing test cannot carry that approval forward on its own.

> **Verifiable acceptance** is a process that lets an independent reviewer check which terms applied to a delivery, what evidence supported the review and what the accepting party decided about that specific submission.

### The test of a durable record

Imagine the supplier’s system is no longer available. Give a reviewer the exported record, a candidate file and an independently chosen basis for trusting the issuer. Can the reviewer tell which revision the buyer accepted? Can the reviewer explain the earlier decision and identify what remains unknown?

This test matters when a human accepts an agent’s work, an agent reviews a supplier’s work, or another organization inherits the decision. In each case the recipient needs to know how far the evidence goes.

### Scope

We use **buyer** for the party entitled to decide under the agreement, including an internal team. **Supplier** means the party delivering the work. The same person or system can perform several roles. The record should make each role visible.

ProofTask proposes this framework for explicit acceptance. It covers corrections and rejections as well as approvals. An agreement that treats silence as consent raises a different question outside this paper’s scope.

## Five principles for a reviewable handover

The first four principles describe the decision. The fifth asks whether a recipient can check it after the parties change tools.

| Principle | What the record should preserve |
| --- | --- |
| Prior agreement | The terms both parties confirmed, including criteria, exclusions, required evidence and the rule for deciding. |
| Delivery identity | The exact submission, its predecessor and the materials it contains. For an ongoing service, identify the period and the population of events under review. |
| Evidence binding | The observation behind each finding, its source and any missing or conflicting evidence. |
| Explicit decision | Who acted, for which party, with what stated authority, on which submission and with what outcome. |
| Independent verification | A way for the recipient to check the record’s origin and integrity under its own trust policy and report limitations. |

### Three questions that require separate answers

**Did the work meet the criteria?** An evaluator compares evidence with each requirement. An absent test log can leave the answer open. A log showing the wrong output can establish failure.

**Did the buyer accept the submission?** Even a complete set of passing tests can leave the decision pending. Only a decision by a party entitled to make it establishes explicit acceptance under this framework.

**May another system act?** A deployment, invoice or payment follows its own authorization rules. The recipient may need a fresh status check or proof of authority beyond the record.

A signature can preserve an inaccurate statement. A reviewer should distinguish what the issuer recorded from what the reviewer independently established.

## A valid record and the wrong file

Our [public workflow example](https://github.com/cognitive-emergence/prooftask-integrations/tree/2a8222515341962cdc6e286dee24f3ecc39b5682/n8n/examples/client-signoff) uses a synthetic buyer and supplier. The buyer requires each distinct support ticket to enter the queue once per run, in the order first seen. Both revisions receive the same three notifications.

**Input**   T-104, T-104, T-205

| Submitted file | Observed queue | Buyer decision |
| --- | --- | --- |
| workflow-v1.json | T-104, T-104, T-205 | Request changes |
| workflow-v2.json | T-104, T-205 | Accept revision 2 |

### What the release engineer checks

1. **Read the decision.** The record includes both submissions. The first request for changes remains part of the history. The buyer’s acceptance points to the second submission.
2. **Match the file.** Compare the candidate file’s full digest with the one recorded for the accepted submission. Both files appear in the history. Matching any file in the history would incorrectly admit revision 1.
3. **Check the behavior when required.** Replay the input against each workflow. The second revision removes the repeated ticket. A signature check alone cannot establish that behavior.

### Two ways to overstate the result

**Same record, different file.** Give the engineer revision 1. The record still verifies. The candidate file fails the comparison with the accepted revision.

**Same file, broader claim.** Give the engineer revision 2 and ask whether retries tomorrow will create duplicates. The test covered one execution. Preventing duplicates across runs requires persistent state and a separate test.

The first problem is a mismatch. The second is an unanswered question. A useful review explains which one occurred.

## When an agent acts for the buyer

Consider an AI support pilot. The agreement requires ten escalation cases to reach a person. The supplier reports eight successful transfers and provides no logs for the other two. What should the buyer’s agent do?

| Observation | What the reviewer can conclude |
| --- | --- |
| Eight transfers documented, two logs missing | Coverage is incomplete. Ask for the missing evidence. |
| Eight transfers succeeded, two reached the wrong queue | The evidence shows a failure. Request a correction under the agreed rule. |
| All ten transfers documented and correct | This criterion is supported. Check other criteria and who may decide. |

The [worked support example](https://prooftask.com/example) illustrates the first path. The supplier updates one report. The agent software stays at version 1. The submission changes to version 2. Keeping these identifiers separate lets a reviewer see exactly what changed.

### Design a limited delegation

1. **Name the principal.** Record which buyer authorized the agent, the project and agreement version, the allowed actions and when authorization ends.
2. **Separate review from acceptance.** A tool that can inspect logs or request corrections may lack permission to accept. Route the decision to a person when the agreement requires one.
3. **Preserve the basis for the decision.** Bind the evaluation to the submitted revision and record the rule or evaluator used. Keep an explicit decision by the authorized party.
4. **Check again before acting.** A downstream system should apply its own policy to the accepted file, current status and intended action. If a required fact is unavailable, ask for review.

ProofTask’s [agent workflow guide](https://prooftask.com/developers/agent-workflows.md) describes one implementation. The buyer may retain the decision or grant specific authority to its own agent. A supplier’s completion message alone cannot exercise that authority.

## What should travel between systems?

An organization may need to answer two questions years apart. What did the buyer decide then? Is that decision still sufficient for the action we want to take today? Preserve the history and identify any later correction separately.

| What travels | What a recipient still needs |
| --- | --- |
| Agreed terms, submissions, evidence references and decisions | Access to the original materials if a claim must be checked again |
| The issuer’s signature and identity | A basis for trusting the issuer and any required proof of the decision maker’s authority |
| A dated status statement, when available | A freshness rule appropriate to the intended action |

### A handover request buyers can reuse

> For each milestone, provide the agreed criteria, the exact submission identifier, evidence for each criterion and the buyer’s recorded decision. Preserve requests for changes and link each revision to its predecessor. Include instructions for checking the exported record and locating the original materials after the project closes.

### A practical interoperability test

Ask a second organization to review the example with its own reader and trust policy. It should identify revision 2 as accepted and revision 1 as returned for changes. Withhold the original file. Can it still report the decision while declining to confirm a file match?

Then remove any current status information. The reader should preserve the historical finding and flag any action that requires fresher information. Document the tools, inputs, expected answers and disagreements.

Agree on custody and retention before handover. A digest cannot recover a missing original. Use synthetic files for public interoperability reports.

## Reproduction and technical references

ProofTask proposes this framework for use across systems. This appendix describes one implementation. The example uses test identities, a local issuer and the issuer’s clock. Its trust file applies only to this demonstration.

### Reproduce the two-revision case

Download the two workflow exports, result-record.json and demo-trust.json from the [pinned example](https://github.com/cognitive-emergence/prooftask-integrations/tree/2a8222515341962cdc6e286dee24f3ecc39b5682/n8n/examples/client-signoff). Follow the included replay instructions to inspect the queue in n8n. Save the [standalone verifier](https://prooftask.com/developers/verify-conformity.mjs) beside the files. The following checks use Node.js 24 and shasum.

```sh
node verify-conformity.mjs result-record.json demo-trust.json --text
shasum -a 256 workflow-v1.json workflow-v2.json
```

The example reports **VERIFIED_WITH_LIMITATIONS** and closure **COMPLETE**. Read the limitations. The verifier does not inspect the original workflow files. Compare the full digests with the [published replay data](https://github.com/cognitive-emergence/prooftask-integrations/blob/2a8222515341962cdc6e286dee24f3ecc39b5682/n8n/examples/client-signoff/replay.json) and check which submission the buyer accepted.

### References and status

- [TSTO/00](https://github.com/cognitive-emergence/tsto-spec/blob/main/SPEC.md) describes how to evaluate a target change. [JEP–TSTO Binding/02](https://github.com/cognitive-emergence/tsto-spec/blob/main/bindings/JEP-TSTO-Binding-02.md) connects statements to the target they concern.
- [Conformity Record](https://github.com/cognitive-emergence/tsto-spec/blob/main/conformity/1.0/conformity-record.md) separates technical evaluation from acceptance. The [1.2 publication](https://github.com/cognitive-emergence/tsto-spec/tree/main/conformity/1.2), [test suite](https://github.com/cognitive-emergence/tsto-spec/tree/main/conformity/conformance/conformity-1) and [implementer guide](https://prooftask.com/developers/conformity-verifier.md) describe the experimental specification and its test coverage. Paper and specification versions are independent.
- [W3C Verifiable Credentials Data Model v2.0](https://www.w3.org/TR/vc-data-model-2.0/) distinguishes credential verification from establishing the truth of a claim.
- [ProofTask trust center](https://prooftask.com/trust) explains evidence limits. The [GitHub Action](https://github.com/cognitive-emergence/prooftask-verify-action) compares a candidate file with the accepted delivery.

Send reproducible differences to [ProofTask support](https://prooftask.com/support) with public test data only.

**Suggested citation.** ProofTask (2026). *Verifiable Acceptance for Human and AI Agent Work*. White paper, edition 1.0. [Publication page](https://github.com/cognitive-emergence/prooftask-integrations/tree/main/whitepapers/verifiable-acceptance).
