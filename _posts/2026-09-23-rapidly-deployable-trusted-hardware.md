---
layout: post
title: Rapidly Deployable Trusted Hardware
subtitle: From an AI regulation policy to a running verification circuit
description: >-
  A small FPGA project at CAISH on the gap between an assurance claim and what
  its circuit can guarantee .
tags:
  - hardware-assurance
  - formal-methods
  - ai-safety
published: true
hidden: false
permalink: /blog/rapidly-deployable-trusted-hardware
authorship_note: ""
epistemic_status: Project note
epistemic_note: >-
  A one-week prototype. The measurements below concern one small policy-gate
  design targeting a Lattice ECP5 FPGA.
---
Suppose an AI agreement limits the size of training runs. How could a verifier check compliance without trusting the operator? Hardware could provide part of the evidence, but we would need to trust the device producing it.

In August 2026, I explored that question as a participant in the [Cambridge AI Safety Hub's Hardware Assurance Programme](https://caish.org/hardware). I worked with Boyd Kane on *Rapidly Deployable Trusted Hardware*, advised by Jacob Lagerros.

We focused on FPGAs (Field Programmable Gate Arrays), which are chips with circuits that can be reconfigured after manufacture. They let us try a new circuit on existing hardware. Our exploration was on what it would take to trust the steps between an intended rule and the device enforcing it.

<!--more-->

We started small, with a policy gate that forwards permitted packets and blocks denied ones, while counting both. One assurance claim we chose to go onward with was *the report counts every accepted packet.*

Our counter had 32 bits, and after enough accepted packets, it reaches its maximum. The next packet can pass, but the reported count stays fixed. We formalized the claim in Lean, a proof assistant, and proved it false using a constructed input sequence.

The corrected guarantee was then that the report **never overstates** the count and **is exact below the ceiling**. At the ceiling, it means **at least this many**. 

Formalizing the claim made explicit parts of the process where ambiguities can sneak in and diverge from what the report warrants. What is enough for an agreement remains a separate [validation question](/blog/verification-validation-boundary).

## What reached the board

We explored two directions. Boyd brought existing circuit code (RTL) into Lean to prove some of its properties. My direction generated RTL from specifications proved in Lean. A generated policy gate ran on a Lattice ECP5 FPGA, forwarding permitted toy packets and blocking denied ones through a serial interface.

That gave us a working prototype of one component, which did not measure AI training nor verify an agreement. We checked that two implementations were equivalent and that each matched its synthesized circuit; the later steps from that circuit to the configured, physical device still contained trust gaps.

<div class="in-night" markdown="1">
  
**Existing RTL into Lean.** Boyd's parser handles a SystemVerilog subset and lean's kernel checks the parse from source characters to a circuit representation; a mutation test confirms that substituting an incorrect source file breaks the claimed properties. The semantics are cross-checked against Icarus Verilog.

**Lean into RTL.** The generated path connects an abstract specification to a bit-vector model, then to an expression for the next state. Lean's verified bitblaster translates that expression into an and-inverter graph. A small, (unproved) printer emits structural Verilog whose output is independently re-executed against a reference model. Synthesis turns the RTL into a netlist of circuit elements.

**Cost and verification.** In the 20 August policy-gate comparison, the generated core used 302 lookup tables (LUTs), versus 107 for the handwritten core, with 89 flip-flops in each. Sequential equivalence between the two modules and equivalence between each module and its post-synthesis netlist were verified. 

The Verilog printer and register shell lack a preservation proof and there is no equivalence check from netlist to bitstream. The board's serial interface is outside the verified core. Physical behaviour, configuration integrity, timing, faults, and side channels need their own evidence and software proofs do not close these gaps.

If assurance relies on checking generated artifacts, then making those checks practical matters alongside area and speed. 
</div>

From my brief experience with hardware assurance, I saw the first snippets of how much a verifier needs to know the assumptions of what a device's evidence establishes. 

The thought I carry forward is on how to make more of this chain('s parts) independently checkable, while keeping the hardware practical to build and deploy.

For some additional context, here's the [presentation (PDF)]({{ '/assets/presentations/caish-rapidly-deployable-trusted-hardware.pdf' | relative_url }}).

If you are working on hardware assurance or formal methods for AI governance, I'd be glad to [merge thoughts](/about/#contact).
