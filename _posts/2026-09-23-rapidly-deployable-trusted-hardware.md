---
layout: post
title: "Rapidly Deployable Trusted Hardware"
subtitle: "From an AI agreement to a running circuit"
permalink: /blog/rapidly-deployable-trusted-hardware
tags: [hardware-assurance, formal-methods, ai-safety, lean]
description: "What can a verifier conclude from a chip's report? A small FPGA project at CAISH, and the gap between an assurance claim and what the circuit actually guarantees."
epistemic_status: Project note
epistemic_note: A one-week prototype. The measurements below concern one small policy-gate design targeting a Lattice ECP5 FPGA.
authorship_note: "My thoughts were messy, and Claude shaped them into the writing here. A mostly human-written version is in progress."
published: true
---

Suppose an AI agreement limits the size of training runs. How could a verifier check compliance without simply trusting the operator? Hardware could provide part of the evidence. But now we need to trust the device producing it.

In August 2026, I explored that question as a participant in the [Cambridge AI Safety Hub's Hardware Assurance Programme](https://caish.org/hardware). I worked with Boyd Kane on *Rapidly Deployable Trusted Hardware*, advised by Jacob Lagerros.

We focused on FPGAs: chips whose circuits can be reconfigured after manufacture. They let us try a new circuit on existing hardware. Our question was what it would take to trust the steps between an intended rule and the device enforcing it:

> Intent → specification → circuit design → configured FPGA → observed behaviour

<!--more-->

## The sentence that was false

We started small: a policy gate that forwards permitted packets, blocks denied ones, and counts both. One assurance claim sounded straightforward: *the report counts every accepted packet.*

Our counter had 32 bits. After enough accepted packets, it reaches its maximum. The next packet can pass, but the reported count stays put. We formalized the claim in Lean, a proof assistant, and proved it false using a constructed input sequence.

The corrected guarantee is precise: the report **never overstates** the count and **is exact below the ceiling**. At the ceiling, it means **at least this many**. The readout alone cannot distinguish reaching that limit from exceeding it.

An auditor needs that distinction. Formalizing the claim made explicit what the report warrants. Whether that is enough for an agreement remains a separate [validation question](/blog/verification-validation-boundary).

<div class="in-night" markdown="1">
For an uninterrupted run from the initial state, the proved relationship is `reported = min(accepted, 2^32 - 1)`. The counter saturates instead of wrapping to zero. The counterexample is a sequence of `2^32` accepted packets. This is a limit of the particular counting scheme: finite circuits can still satisfy universal properties, such as never forwarding a forbidden packet.
</div>

## What reached the board

We explored two directions. Boyd brought existing circuit code, called RTL, into Lean to prove properties of it. My direction generated RTL from specifications proved in Lean. A generated policy gate ran on a Lattice ECP5 FPGA, forwarding permitted toy packets and blocking denied ones through a serial interface.

That gave us a working prototype of one component. It did not measure AI training or verify an agreement. We checked that two implementations were equivalent and that each matched its synthesized circuit; the later steps from that circuit to the configured, physical device still contained trust gaps.

<div class="in-night" markdown="1">
**Existing RTL into Lean.** Boyd's parser handles a SystemVerilog subset. Lean's kernel checks the parse from source characters to a circuit representation; a mutation test confirms that substituting an incorrect source file breaks the claimed properties. Faithful copying of the file and the adequacy of the language semantics remain assumptions. The semantics are cross-checked against Icarus Verilog.

**Lean into RTL.** The generated path connects an abstract specification to a cycle-accurate bit-vector model, then to an expression for the next state. Lean's verified bitblaster translates that expression into an and-inverter graph. A small, unproved printer emits structural Verilog, whose output is independently re-executed against a reference model. Synthesis turns the RTL into a netlist of circuit elements.

**Cost and checks.** In the 20 August policy-gate comparison, the generated core used 302 lookup tables (LUTs), versus 107 for the handwritten core, with 89 flip-flops in each. Reported maximum frequencies were 230.4 and 317.9 MHz respectively: about 2.8 times the LUTs and 28% lower maximum frequency for this design. Sequential equivalence between the two modules, and equivalence between each module and its post-synthesis netlist, were proved.

**A second cost: checking the output.** With the same mirrored properties, the handwritten module's unbounded proof completed in under a second. The generated module passed a bounded check to depth 12, but its unbounded proof remained unresolved after more than 15 minutes of k-induction and 10 minutes of IC3/PDR. Our explanation is that the generated bit-level graph loses word-level structure useful to those checkers. This is an observation from one experiment, not a general ranking of the approaches.

**Still trusted.** The Verilog printer and register shell lack a preservation proof; there is no equivalence check from netlist to bitstream. The board's serial interface is outside the verified core. Physical behaviour, configuration integrity, timing, faults, and side channels need their own evidence. The software proofs do not close those gaps.
</div>

<div class="in-beyond" markdown="1">
The checkability result suggests a design criterion for future generators: preserve structure that independent checkers can use. If assurance relies on checking generated artifacts, then making those checks practical matters alongside area and speed. Proving more of the generation pipeline does not automatically make its output easier to audit.
</div>

For hardware assurance to support AI governance, a verifier needs to know exactly what a device's evidence establishes, and under which assumptions. The question I want to carry forward is how to make more of this chain independently checkable, while keeping the hardware practical to build and deploy.

[Presentation (PDF)]({{ '/assets/presentations/caish-rapidly-deployable-trusted-hardware.pdf' | relative_url }}). If you are working on hardware assurance or formal methods for AI governance, I'd be glad to [compare notes](/about/#contact).
