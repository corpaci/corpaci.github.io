---
layout: post
title: "The Verification/Validation Boundary"
permalink: /blog/verification-validation-boundary
tags: [formal-methods, ai-safety, interpretability]
description: "Why checking an implementation against a specification leaves a separate correspondence question."
epistemic_status: Conceptual note
epistemic_note: The verification/validation distinction is standard engineering practice. The connection to Tarski is an analogy, not a theorem about every validation task.
authorship_note: "Drafted from my notes with AI editing assistance."
published: true
---

In systems engineering, **verification** asks whether an implementation satisfies its specification (*did we build it right?*), while **validation** asks whether the specification captures what was actually intended (*did we build the right thing?*).

<!--more-->

Verification can be mechanized. Given a formal specification and a system, a checker can prove—or refute—that the system satisfies the stated properties. Hardware formal verification tools do this routinely.

Validation is a different kind of obligation. A specification cannot certify its own correspondence to the world, to users, or to the policy goal that motivated it. Checking that correspondence requires evidence from outside the formal check itself.

Better requirements engineering narrows the gap, but whenever a formal artifact stands in for an external requirement, two distinct obligations remain: checking the implementation against the spec, and checking that the spec still means what we meant. Tarski's undefinability theorem offers a rough analogy here—verification stays inside a declared formal relation, while validation introduces an external reference—though not a proof that validation is impossible.

The same boundary shows up across AI safety work:

- **Test suites:** A passing suite proves the code satisfies the tests, not that the tests specify the desired behaviour.
- **Interpretability probes:** A probe that reliably activates on royalty-related inputs establishes correlation under that probe, not that the feature is what the model uses to represent royalty.
- **Formal proofs and audits:** A proof establishes security or compliance relative to a declared threat model and assumptions, not that those assumptions hold in deployment.

The practical discipline is to state explicitly which side of the boundary a result establishes: *this check proves X under assumptions W; establishing whether X still implies what we care about requires separate evidence Y.*

<div class="in-night" markdown="1">

**Scope of the analogy:** Verification checks implementations relative to specifications; validation checks whether the specification corresponds to external intent. Calling validation a "metalanguage" question is useful shorthand, not a formal reduction to Tarski's theorem. Better tooling and counterexample-guided review improve validation even though a spec cannot self-certify.

**In interpretability:** Finding an activation pattern is a measurement result; showing that the pattern causally mediates a concept requires targeted interventions and controls.

**In hardware:** Formal verification shows that a circuit satisfies its stated properties. Bugs that survive may come from missing properties, violated environmental assumptions, tool bugs, or physical effects outside the verified model.

</div>
