# Verifiable Acceptance for Human and AI Agent Work

**ProofTask** · White paper · Edition 1.0 · 22 December 2026

[简体中文](README.zh-CN.md) · [English PDF](verifiable-acceptance.pdf) · [Technical guide](https://prooftask.com/developers/verifiable-acceptance)

## Which version did the buyer accept?

A supplier delivers a workflow. A buyer spots a duplicate support ticket and asks for a fix. The supplier delivers again. The buyer replies “approved.” A month later, a release engineer finds two exports. Which one can she deploy under that approval?

The chat preserves a decision. The test log preserves an observation. Neither tells the engineer which file the buyer reviewed unless someone kept the connection between them.

> **Verifiable acceptance** is the practice of recording an authorized decision about a specific delivery against agreed criteria, with evidence that lets another party check what was agreed, what was submitted and what was decided.

We propose a practical test for this definition. Give an independent reviewer the record, the candidate file and a basis for trusting the issuer. Can the reviewer identify the accepted revision, explain why the earlier one was returned and state which facts remain unknown without logging in to the supplier’s system?

### Who can use this paper

- **Buyers** can specify what they expect to receive at handover.
- **Suppliers** can preserve a correction without losing the history of the first submission.
- **Developers** can keep a passing test, a buyer’s decision and a release instruction distinct.

This paper presents ProofTask’s proposed framework. The example is synthetic and reproducible. The five principles below are design recommendations. Conformity has its own versioned technical specifications and remains experimental.

## Five principles for a reviewable handover

A useful record should let a reviewer resolve five questions. A small team can apply these principles before choosing a file format or a service.

| Principle | Question a reviewer should be able to answer |
| --- | --- |
| Prior agreement | Which version of the criteria did the parties confirm? What was out of scope? |
| Delivery identity | Which exact artifact or service period did the supplier submit? What changed since the last submission? |
| Evidence binding | Which observation supports each criterion? Can the reviewer locate the source and see what is missing? |
| Explicit decision | Who acted for the buyer, under what authority, on which submission, and with what decision? |
| Independent verification | What can another organization check using the exported record and its own trust policy? |

### Three different questions

**Did the work meet a criterion?** A test may support a positive or negative finding. Missing or conflicting evidence can leave the answer undetermined. A deadline rule can affect the outcome only within the terms the parties agreed.

**Did the buyer accept?** A reviewer may ask for more evidence even when every reported test passed. Capture that request. Keep a later decision attached to the submission it covers.

**May a system act?** A release, invoice or payment requires the applicable downstream authorization. A recipient also needs to consider later corrections and whether the evidence is current enough for the intended action.

### A useful boundary

A signed record can preserve a false statement accurately. An issuer’s account of who acted may need corroboration. For a high-impact decision, the buyer should specify in advance how the recipient will check authority, evidence quality and current status.

## One ticket twice, then once

In our [public n8n example](https://github.com/cognitive-emergence/prooftask-integrations/tree/2a8222515341962cdc6e286dee24f3ecc39b5682/n8n/examples/client-signoff), the buyer and supplier use separate test accounts. The supplier submits two workflow exports. The buyer requires each distinct ticket to appear once per run, in the order first seen.

The test input is T-104, T-104, T-205. Both revisions receive the same input.

| Submitted file | Observed queue | Buyer decision |
| --- | --- | --- |
| workflow-v1.json | T-104, T-104, T-205 | Request changes |
| workflow-v2.json | T-104, T-205 | Accept revision 2 |

### Reproduce the check

Download the two workflow files, result-record.json and demo-trust.json from the example. Save the [standalone verifier](https://prooftask.com/developers/verify-conformity.mjs) beside them. Review the files before running them. With Node.js 24 and shasum installed, run the following commands in that directory.

```sh
node verify-conformity.mjs result-record.json demo-trust.json --text
shasum -a 256 workflow-v1.json workflow-v2.json
```

For this fixture, the verifier reports **VERIFIED_WITH_LIMITATIONS** and closure **COMPLETE**. Read the buyer’s decision, follow it to the second submission and compare the full file digests with the published [replay data](https://github.com/cognitive-emergence/prooftask-integrations/blob/2a8222515341962cdc6e286dee24f3ecc39b5682/n8n/examples/client-signoff/replay.json). The second digest starts with a80d8bc7. The first starts with 3de18fc4. Prefixes are for orientation only.

The original record still verifies when someone hands the engineer the wrong file. Comparing the file with the accepted submission catches the error. Replaying the workflow separately tests the behavior.

**Scope.** The demonstration uses a local issuer, its clock and test keys. Use the demo trust file only for this fixture. Duplicates across separate runs fall outside the test. That claim would require a different test and persistent state.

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

A buyer may replace a project tool, a supplier may leave, and a reviewer may work offline. To preserve the decision, separate the history from the files it references and from any later statement about its status.

| What travels | What a recipient still needs |
| --- | --- |
| A record of the agreement, submissions, evidence references and decisions | Original files or other sources when a claim must be checked again |
| An issuer’s signature and identifying information | A basis for trusting that issuer and any required evidence of the actor’s authority |
| A dated status statement, when available | A freshness policy appropriate to the current action |

### A handover request buyers can reuse

> For each milestone, provide the agreed criteria, the exact submission identifier, evidence for each criterion and the buyer’s recorded decision. Preserve requests for changes and link each revision to its predecessor. Include instructions for checking the exported record and locating the original materials after the project closes.

### Test interoperability with a second organization

Give the recipient a test package and both revisions from the worked example. Let the recipient choose its own reader and trust policy. Ask it to identify the accepted file, explain the first decision and list every conclusion it cannot support. Repeat with a required file missing and with no current status available.

A useful report names the writer and reader versions, the test inputs, the expected and observed decisions, and any unresolved differences. An independent organization should be able to publish a disagreement without exposing customer data.

### Keep the disclosure proportionate

Decide who retains the originals and for how long. Share only the materials the recipient needs. A file digest cannot recover a missing original. A restricted link may expire before a later review.

## Implementation notes and sources

These documents answer different questions. The framework can be evaluated independently of the ProofTask service. The edition number on this paper is separate from each specification’s version.

### Completion and judgment

- [TSTO/00](https://github.com/cognitive-emergence/tsto-spec/blob/main/SPEC.md) describes a target change, its constraints and the policy for evaluating evidence. Section 10 distinguishes satisfied, unsatisfied and indeterminate results.
- [JEP–TSTO Binding/02](https://github.com/cognitive-emergence/tsto-spec/blob/main/bindings/JEP-TSTO-Binding-02.md) connects statements about a result to the target they concern.
- [Conformity Record](https://github.com/cognitive-emergence/tsto-spec/blob/main/conformity/1.0/conformity-record.md) distinguishes technical evaluations from acceptance decisions. The [1.2 publication](https://github.com/cognitive-emergence/tsto-spec/tree/main/conformity/1.2) adds delegated technical evaluation and a verification procedure.

### Independent review

- [W3C Verifiable Credentials Data Model v2.0](https://www.w3.org/TR/vc-data-model-2.0/) explains the distinction between verifying a credential and establishing the truth of its claims.
- [Conformity test suite](https://github.com/cognitive-emergence/tsto-spec/tree/main/conformity/conformance/conformity-1) and [implementer guide](https://prooftask.com/developers/conformity-verifier.md) provide test cases and expected reports. Read the stated coverage limits before describing compatibility.
- [ProofTask trust center](https://prooftask.com/trust) documents the evidence available at each level. The [verification action](https://github.com/cognitive-emergence/prooftask-verify-action) shows how a release workflow can compare a file with an accepted delivery.

### Invitation to reproduce

We welcome reports from independent teams. Send the public example identifier, tool version and any difference in interpretation to [ProofTask support](https://prooftask.com/support). Keep private records and credentials out of reports.

**Suggested citation.** ProofTask (2026). *Verifiable Acceptance for Human and AI Agent Work*. White paper, edition 1.0. [Publication page](https://github.com/cognitive-emergence/prooftask-integrations/tree/main/whitepapers/verifiable-acceptance).
