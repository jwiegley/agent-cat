{-# LANGUAGE GADTs #-}
{-# LANGUAGE LambdaCase #-}
{-# LANGUAGE OverloadedStrings #-}
{-# LANGUAGE RankNTypes #-}
{-# LANGUAGE TypeFamilies #-}

-- |
-- Module      : Agentic.Workflow
-- Description : Workflows as dialogues, and their two observations.
--
-- @[[Workflow a]]@ = a dialogue that ends with an @a@: the Lean object @Dlg A@
-- of @model\/Agentic\/Core\/Dlg.lean@. A dialogue is an answer, or a question
-- with a continuation that receives the reply. Its meaning is the pair of
-- observations 'run' and 'trace' at every 'World'.
module Agentic.Workflow
  ( -- * Questions
    Addressee (..),
    Scope (..),
    Party (..),
    Intent (..),
    Code (..),
    Question (..),
    sameCode,
    codeName,
    Key,
    key,

    -- * Parties
    model,
    tool,
    person,
    runs,
    command,
    servedBy,
    thinking,
    redraw,

    -- * Question formers
    text,
    verdict,
    flag,
    structured,

    -- * Groups of questions
    Asks (..),
    one,
    runAsks,

    -- * Workflows
    Workflow (..),
    Asking (..),
    askRecord,
    askAll,
    askNamed,
    act,
    note,
    under,
    panel,
    panelText,
    Outcome (..),
    candidate,
    RefusalPolicy (..),
    reviseWith,
    revising,
    revisingOn,

    -- * Meaning
    World (..),
    Event (..),
    run,
    trace,
  )
where

import Agentic.Answer
import Agentic.Schema (Fields, Schema, project, schemaOf)
import Control.Monad (ap, liftM)
import Data.Aeson (Value)
import Data.Functor.Const (Const (..))
import Data.Functor.Identity (Identity (..))
import Data.Kind (Type)
import Data.Text (Text)
import qualified Data.Text as T
import Data.Type.Equality ((:~:) (Refl))

-- | @[[Addressee]]@ = the party that answers.
data Addressee
  = -- | An agent that answers and reads the working tree.
    Model Text
  | -- | An agent that may change the working tree.
    Tool Text
  | -- | The operator.
    Person Text
  | -- | A named command with its arguments. The host runs it with the prompt
    -- on its standard input, so a check is an exit status and not a claim.
    Command Text Text [Text]
  deriving (Eq, Ord, Show)

-- | @[[Scope]]@ = the standing conditions of a question: a model axis and a
-- mode axis, each the last-wins monoid on 'Maybe'. The right operand wins
-- where it speaks, so the innermost scope wins.
data Scope = Scope {scopeModel :: Maybe Text, scopeMode :: Maybe Text}
  deriving (Eq, Ord, Show)

instance Semigroup Scope where
  Scope a b <> Scope c d = Scope (lastOf a c) (lastOf b d)
    where
      lastOf x y = maybe x Just y

instance Monoid Scope where
  mempty = Scope Nothing Nothing

-- | An addressee with the scope and the draw of the questions put to it.
data Party = Party {partyWho :: Addressee, partyScope :: Scope, partyDraw :: Int}
  deriving (Eq, Ord, Show)

model, tool, person :: Text -> Party
model n = Party (Model n) mempty 0
tool n = Party (Tool n) mempty 0
person n = Party (Person n) mempty 0

-- | A command, named by its program.
runs :: Text -> [Text] -> Party
runs cmd = command cmd cmd

-- | A command with a name of its own.
command :: Text -> Text -> [Text] -> Party
command n cmd args = Party (Command n cmd args) mempty 0

-- | Set the model axis of the scope.
servedBy :: Party -> Text -> Party
servedBy p m = p {partyScope = partyScope p <> Scope (Just m) Nothing}

-- | Set the mode axis of the scope, which the host reads as a thinking level.
thinking :: Party -> Text -> Party
thinking p m = p {partyScope = partyScope p <> Scope Nothing (Just m)}

-- | Select an independent draw. A question at another draw is another
-- question.
redraw :: Party -> Int -> Party
redraw p i = p {partyDraw = i}

-- | @[[Intent]]@ = how an occurrence is executed. The meaning forgets it.
data Intent = Consult | Observe | Effect
  deriving (Eq, Ord, Show)

-- | @[[Code a]]@ = a tag for the answer type @a@.
data Code a where
  CText :: Code Text
  CVerdict :: Code Verdict
  CFlag :: Code Bool
  CAck :: Code ()
  CJson :: Schema -> Code Value

sameCode :: Code a -> Code b -> Maybe (a :~: b)
sameCode a b = case (a, b) of
  (CText, CText) -> Just Refl
  (CVerdict, CVerdict) -> Just Refl
  (CFlag, CFlag) -> Just Refl
  (CAck, CAck) -> Just Refl
  (CJson s, CJson t) | s == t -> Just Refl
  _ -> Nothing

-- | The name of a code on the wire. The acknowledgement is spelled @receipt@.
codeName :: Code a -> Text
codeName = \case
  CText -> "text"
  CVerdict -> "verdict"
  CFlag -> "flag"
  CAck -> "receipt"
  CJson _ -> "structured"

-- | @[[Question a]]@ = one question with an answer in @a@: who is asked, under
-- which scope, in which words, and at which draw, with its intent.
data Question a = Question
  { qCode :: Code a,
    qWho :: Addressee,
    qScope :: Scope,
    qPrompt :: Text,
    qDraw :: Int,
    qIntent :: Intent
  }

-- | The identity of a bare question. Two questions with one key are one
-- question, and the intent is not part of it.
type Key = (Text, Addressee, Scope, Text, Int)

key :: Question a -> Key
key q = (code, qWho q, qScope q, qPrompt q, qDraw q)
  where
    code = case qCode q of
      CJson s -> T.pack (show s)
      c -> codeName c

question :: Code a -> Party -> Text -> Question a
question c (Party who scope draw) p = Question c who scope p draw intent
  where
    intent = case who of
      Command {} -> Observe
      _ -> Consult

text :: Party -> Text -> Question Text
text = question CText

verdict :: Party -> Text -> Question Verdict
verdict = question CVerdict

flag :: Party -> Text -> Question Bool
flag = question CFlag

structured :: Schema -> Party -> Text -> Question Value
structured = question . CJson

-- | @[[Asks x]]@ = a finite ordered group of questions and a function of
-- their answers: the free applicative on 'Question'. The questions of a group
-- do not depend on one another, so a host may serve them at the same time.
data Asks x where
  Pure :: x -> Asks x
  Ap :: Question a -> Asks (a -> x) -> Asks x

instance Functor Asks where
  fmap f = \case
    Pure x -> Pure (f x)
    Ap q k -> Ap q (fmap (f .) k)

instance Applicative Asks where
  pure = Pure
  Pure f <*> y = fmap f y
  Ap q k <*> y = Ap q (flip <$> k <*> y)

one :: Question a -> Asks a
one q = Ap q (Pure id)

-- | The unique applicative morphism that extends a map of questions. The
-- effects occur in the written order of the questions.
runAsks :: (Applicative f) => (forall a. Question a -> f a) -> Asks x -> f x
runAsks h = \case
  Pure x -> pure x
  Ap q k -> (\a f -> f a) <$> h q <*> runAsks h k

-- | See the module header. A 'Note' is narration for the operator, and the
-- meaning erases it.
data Workflow a where
  Done :: a -> Workflow a
  Ask :: Asks x -> (x -> Workflow a) -> Workflow a
  Note :: Text -> Workflow a -> Workflow a

instance Functor Workflow where
  fmap = liftM

instance Applicative Workflow where
  pure = Done
  (<*>) = ap

-- | Sequencing continues every leaf.
--
-- > run w (p >>= k) = run w (k (run w p))
-- > trace w (p >>= k) = trace w p ++ trace w (k (run w p))
instance Monad Workflow where
  Done a >>= k = k a
  Ask qs f >>= k = Ask qs (\x -> f x >>= k)
  Note t p >>= k = Note t (p >>= k)

-- | A question determines both its answer and the dialogue that can ask it.
-- Ordinary questions admit sharing. Live forms require a fresh exchange.
class Asking q where
  type Dialogue q :: Type -> Type
  ask :: q a -> Dialogue q a

instance Asking Question where
  type Dialogue Question = Workflow
  ask = askAll . one

-- | Project the answer to one structured question. An unreadable wire reply
-- follows the structured decoder. Projection failure returns 'Nothing'.
--
-- > askRecord fs p msg = project fs <$> ask (structured (schemaOf fs) p msg)
askRecord :: Fields a -> Party -> Text -> Workflow (Maybe a)
askRecord fs p msg = project fs <$> ask (structured (schemaOf fs) p msg)

-- | Put a group of questions together.
askAll :: Asks a -> Workflow a
askAll qs = Ask qs Done

-- | Put one ordered group of questions and keep each label with its reply.
-- The inner traversal retains the label. The outer traversal stays in 'Asks'.
--
-- > run w (askNamed qs) = zip (map fst qs) (run w (askAll (traverse (one . snd) qs)))
-- > trace w (askNamed qs) = trace w (askAll (traverse (one . snd) qs))
askNamed :: [(k, Question a)] -> Workflow [(k, a)]
askNamed = askAll . traverse (traverse one)

-- | Request a change. The answer carries no information, and the request is
-- always put, because an effect is never answered from memory.
act :: Party -> Text -> Workflow ()
act p t = ask (question CAck p t) {qIntent = Effect}

-- | Record a line of narration. @trace w (note t) = []@.
note :: Text -> Workflow ()
note t = Note t (Done ())

-- | Enter a scope for every question of a workflow. The scope of a question
-- is to the right of the entered scope, so the question wins where it speaks.
--
-- > under mempty p = p
-- > under s (under t p) = under (s <> t) p
under :: Scope -> Workflow a -> Workflow a
under s = \case
  Done a -> Done a
  Note t p -> Note t (under s p)
  Ask qs k -> Ask (relabel qs) (under s . k)
  where
    relabel :: Asks x -> Asks x
    relabel = \case
      Pure x -> Pure x
      Ap q k -> Ap q {qScope = s <> qScope q} (relabel k)

-- | Put every verdict question together and multiply the replies.
--
-- > run w (panel qs) = mconcat (map (answer w) qs)
-- > trace w (panel qs) = map (event w) qs
panel :: [Question Verdict] -> Workflow Verdict
panel qs = askAll (mconcat <$> traverse one qs)

-- | Put every text question together, and fence each reply under its name in
-- the written order.
panelText :: [(Text, Question Text)] -> Workflow Text
panelText ms = foldMap (uncurry block) <$> askNamed ms

-- | How a bounded revision ended, with the candidate that it held.
data Outcome a
  = -- | A review approved this candidate.
    Settled a
  | -- | The last review objected to this candidate.
    Unsettled a
  | -- | A review refused to answer about this candidate.
    Abandoned a
  deriving (Eq, Show)

candidate :: Outcome a -> a
candidate = \case
  Settled a -> a
  Unsettled a -> a
  Abandoned a -> a

-- | The choice between the refusal branches of Lean's @Plan.revising@ and
-- @Plan.revisingOn@. Approval and ordinary objections do not depend on it.
data RefusalPolicy = AmendOnRefusal | AbandonOnRefusal
  deriving (Eq, Show)

-- | Review first and make at most the given number of amendments. A bound
-- of @n >= 0@ permits one to @n + 1@ reviews. An amendment receives the
-- reviewer's original verdict, including a refusal.
--
-- > reviseWith AmendOnRefusal   = revising
-- > reviseWith AbandonOnRefusal = revisingOn
reviseWith :: RefusalPolicy -> Int -> a -> (a -> Workflow Verdict) -> (a -> Verdict -> Workflow a) -> Workflow (Outcome a)
reviseWith policy bound initial check amend = go bound initial
  where
    go n a = do
      v <- check a
      case (tag v, policy) of
        (Approved, _) -> pure (Settled a)
        (Refused, AbandonOnRefusal) -> pure (Abandoned a)
        _ | n <= 0 -> pure (Unsettled a)
          | otherwise -> amend a v >>= go (n - 1)

-- | @Plan.revising@: a refusal counts as an objection. An exhausted revision
-- returns its last candidate as 'Unsettled' and never returns 'Abandoned'.
revising :: Int -> a -> (a -> Workflow Verdict) -> (a -> Verdict -> Workflow a) -> Workflow (Outcome a)
revising = reviseWith AmendOnRefusal

-- | @Plan.revisingOn@: a refusal abandons the revision at once.
revisingOn :: Int -> a -> (a -> Workflow Verdict) -> (a -> Verdict -> Workflow a) -> Workflow (Outcome a)
revisingOn = reviseWith AbandonOnRefusal

-- | @[[World]]@ = a total answer sheet: every question has one answer.
newtype World = World (forall a. Question a -> a)

-- | One question and its reply.
data Event where
  Event :: Question a -> a -> Event

-- | What the workflow answers in a world.
run :: World -> Workflow a -> a
run w@(World f) = \case
  Done a -> a
  Note _ p -> run w p
  Ask qs k -> run w (k (runIdentity (runAsks (Identity . f) qs)))

-- | What the workflow consulted in a world, in order.
trace :: World -> Workflow a -> [Event]
trace w@(World f) = \case
  Done _ -> []
  Note _ p -> trace w p
  Ask qs k ->
    getConst (runAsks (\q -> Const [Event q (f q)]) qs)
      ++ trace w (k (runIdentity (runAsks (Identity . f) qs)))
