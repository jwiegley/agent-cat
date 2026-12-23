import Agentic.Core.Dlg

/-!
# Dialogues with a causal respondent

An ordinary dialogue sees one world until the next live exchange. The
respondent may choose a different world after that exchange. It may use the
entire preceding history to answer the exchange itself. In particular the
unobservable second answer in `Dlg.not_forcing` can be observed for a live
request. This makes no change to what a `Dlg` observes.
-/

namespace Agentic.Core.Script

variable {I : Type} {R : I → Type} {ε A B S : Type}

/-- A dependent pair of a request and its outcome, including interruption. -/
abbrev Exchange (R : I → Type) (ε : Type) := Σ i, Except ε (R i)

/-- The free monoid on ordinary events and live exchanges, in occurrence order. -/
abbrev History (R : I → Type) (ε : Type) := List (Event ⊕ Exchange R ε)

/-- A family of worlds indexed by live prefixes and a causal answer function
indexed by the full history and the request. -/
structure Respondent (R : I → Type) (ε : Type) where
  world : List (Exchange R ε) → Ω
  reply : History R ε → (i : I) → Except ε (R i)

/-- The observation space of a script: at each respondent and history, an
outcome and the resulting history. Interruption preserves the history. -/
abbrev Observation (R : I → Type) (ε : Type) :=
  ReaderT (Respondent R ε) (ExceptT ε (StateM (History R ε)))

/-- Evaluation at a respondent and an initial history. -/
def observe (ρ : Respondent R ε) (p : Observation R ε A) (h : History R ε) :
    Except ε A × History R ε := ((p.run ρ).run.run h).run

/-- D4. Composition uses precisely the history of the first action, even
when that action stops and no continuation runs. -/
theorem observe_bind (ρ : Respondent R ε) (p : Observation R ε A)
    (k : A → Observation R ε B) (h : History R ε) :
    observe ρ (p >>= k) h = match observe ρ p h with
      | (.ok a, t) => observe ρ (k a) t
      | (.error e, t) => (.error e, t) := by
  change (ExceptT.bindCont (fun a => (k a).run ρ) (observe ρ p h).1).run
    (observe ρ p h).2 = _
  cases observe ρ p h with
  | mk a t => cases a <;> rfl

/-- D3. Each request appends its own outcome, including a refusal to proceed. -/
def exchange (i : I) : Observation R ε (R i) := fun ρ => ExceptT.mk fun h =>
  let r := ρ.reply h i
  (r, h ++ [.inr ⟨i, r⟩])

theorem observe_exchange (ρ : Respondent R ε) (i : I) (h : History R ε) :
    observe ρ (exchange i) h = (ρ.reply h i, h ++ [.inr ⟨i, ρ.reply h i⟩]) := rfl

/-- D1. The embedding of a fixed-world dialogue contributes its answer and
its entire trace, not just the events that missed a memo table. -/
def embed (p : Dlg A) : Observation R ε A := fun ρ => ExceptT.mk fun h =>
  let ω := ρ.world (h.filterMap Sum.getRight?)
  (.ok (p.run ω), h ++ (p.trace ω).map Sum.inl)

theorem observe_embed (ρ : Respondent R ε) (p : Dlg A) (h : History R ε) :
    observe ρ (embed p) h =
      let ω := ρ.world (h.filterMap Sum.getRight?)
      (Except.ok (p.run ω), h ++ (p.trace ω).map Sum.inl) := rfl

/-- Ordinary events cannot change the live prefix that determines the world. -/
theorem live_append_trace (h : History R ε) (t : Trace) :
    (h ++ t.map Sum.inl).filterMap Sum.getRight? = h.filterMap Sum.getRight? := by
  rw [List.filterMap_append]
  have : (t.map (Sum.inl (β := Exchange R ε))).filterMap Sum.getRight? = [] := by
    induction t with
    | nil => rfl
    | cons _ _ ih => exact ih
  rw [this, List.append_nil]

/-- D2. The embedding sends the dialogue unit to the script unit. -/
theorem embed_pure (a : A) : embed (pure a) = (pure a : Observation R ε A) := by
  apply ReaderT.ext
  intro ρ
  apply ExceptT.ext
  apply StateT.ext
  intro h
  change observe ρ (embed (pure a)) h = (Except.ok a, h)
  simp [observe_embed]

/-- D2. Splitting an ordinary dialogue at a bind preserves both observations. -/
theorem embed_bind (p : Dlg A) (k : A → Dlg B) :
    embed (p >>= k) = (embed p >>= fun a => embed (k a) : Observation R ε B) := by
  apply ReaderT.ext
  intro ρ
  apply ExceptT.ext
  apply StateT.ext
  intro h
  change observe ρ (embed (p >>= k)) h = observe ρ (embed p >>= fun a => embed (k a)) h
  simp only [observe_bind, observe_embed, Dlg.run_bind', Dlg.trace_bind', List.map_append,
    live_append_trace, List.append_assoc]

/-- D5. State local to a script is unchanged by lifting a base action. -/
theorem lift_run {M : Type → Type} [Monad M] [LawfulMonad M] (p : M A) (s : S) :
    (StateT.lift p).run s = (fun a => (a, s)) <$> p := by
  simp [StateT.lift, StateT.run]

/-- D5. A continuation receives the private state produced with its argument. -/
theorem state_bind {M : Type → Type} [Monad M] (p : StateT S M A)
    (k : A → StateT S M B) (s : S) :
    (p >>= k).run s = (p.run s >>= fun (a, t) => (k a).run t) := StateT.run_bind p k s

/-- The same request can receive two different answers in a single script. -/
theorem repeated_live :
    let ρ : Respondent (fun _ : Unit => Nat) Unit :=
      ⟨fun _ => worldOf [], fun h _ => .ok h.length⟩
    (observe ρ (do let a ← exchange ()
                   let b ← exchange ()
                   pure (a, b)) []).1 = .ok (0, 1) := rfl

end Agentic.Core.Script
