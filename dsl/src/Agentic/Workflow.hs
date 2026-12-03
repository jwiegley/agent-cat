{-# LANGUAGE GADTs #-}
{-# LANGUAGE LambdaCase #-}
{-# LANGUAGE OverloadedStrings #-}
{-# LANGUAGE RankNTypes #-}

module Agentic.Workflow
  ( Addressee (..),
    Scope (..),
    Party (..),
    Intent (..),
    Code (..),
    Question (..),
    sameCode,
    codeName,
    Key,
    key,

    model,
    tool,
    person,
    runs,
    command,
    servedBy,
    thinking,
    redraw,

    text,
    verdict,
    flag,
    structured,

    Asks (..),
    one,
    runAsks,

    Workflow (..),
    ask,
    askAll,
    act,
    note,
    under,
    panel,
    panelText,
    Outcome (..),
    candidate,
    revising,
    revisingOn,

    World (..),
    Event (..),
    run,
    trace,
  )
where

import Agentic.Answer
import Agentic.Schema (Schema)
import Control.Monad (ap, liftM)
import Data.Aeson (Value)
import Data.Functor.Const (Const (..))
import Data.Functor.Identity (Identity (..))
import Data.Text (Text)
import qualified Data.Text as T
import Data.Type.Equality ((:~:) (Refl))

data Addressee
  = Model Text
  | Tool Text
  | Person Text
  | Command Text Text [Text]
  deriving (Eq, Ord, Show)

data Scope = Scope {scopeModel :: Maybe Text, scopeMode :: Maybe Text}
  deriving (Eq, Ord, Show)

instance Semigroup Scope where
  Scope a b <> Scope c d = Scope (lastOf a c) (lastOf b d)
    where
      lastOf x y = maybe x Just y

instance Monoid Scope where
  mempty = Scope Nothing Nothing

data Party = Party {partyWho :: Addressee, partyScope :: Scope, partyDraw :: Int}
  deriving (Eq, Ord, Show)

model, tool, person :: Text -> Party
model n = Party (Model n) mempty 0
tool n = Party (Tool n) mempty 0
person n = Party (Person n) mempty 0

runs :: Text -> [Text] -> Party
runs cmd = command cmd cmd

command :: Text -> Text -> [Text] -> Party
command n cmd args = Party (Command n cmd args) mempty 0

servedBy :: Party -> Text -> Party
servedBy p m = p {partyScope = partyScope p <> Scope (Just m) Nothing}

thinking :: Party -> Text -> Party
thinking p m = p {partyScope = partyScope p <> Scope Nothing (Just m)}

redraw :: Party -> Int -> Party
redraw p i = p {partyDraw = i}

data Intent = Consult | Observe | Effect
  deriving (Eq, Ord, Show)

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

codeName :: Code a -> Text
codeName = \case
  CText -> "text"
  CVerdict -> "verdict"
  CFlag -> "flag"
  CAck -> "receipt"
  CJson _ -> "structured"

data Question a = Question
  { qCode :: Code a,
    qWho :: Addressee,
    qScope :: Scope,
    qPrompt :: Text,
    qDraw :: Int,
    qIntent :: Intent
  }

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

runAsks :: (Applicative f) => (forall a. Question a -> f a) -> Asks x -> f x
runAsks h = \case
  Pure x -> pure x
  Ap q k -> (\a f -> f a) <$> h q <*> runAsks h k

data Workflow a where
  Done :: a -> Workflow a
  Ask :: Asks x -> (x -> Workflow a) -> Workflow a
  Note :: Text -> Workflow a -> Workflow a

instance Functor Workflow where
  fmap = liftM

instance Applicative Workflow where
  pure = Done
  (<*>) = ap

instance Monad Workflow where
  Done a >>= k = k a
  Ask qs f >>= k = Ask qs (\x -> f x >>= k)
  Note t p >>= k = Note t (p >>= k)

ask :: Question a -> Workflow a
ask = askAll . one

askAll :: Asks a -> Workflow a
askAll qs = Ask qs Done

act :: Party -> Text -> Workflow ()
act p t = ask (question CAck p t) {qIntent = Effect}

note :: Text -> Workflow ()
note t = Note t (Done ())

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

panel :: [Question Verdict] -> Workflow Verdict
panel qs = askAll (mconcat <$> traverse one qs)

panelText :: [(Text, Question Text)] -> Workflow Text
panelText ms = askAll (T.concat <$> traverse (\(n, q) -> block n <$> one q) ms)

data Outcome a
  = Settled a
  | Unsettled a
  | Abandoned a
  deriving (Eq, Show)

candidate :: Outcome a -> a
candidate = \case
  Settled a -> a
  Unsettled a -> a
  Abandoned a -> a

revising :: Int -> a -> (a -> Workflow Verdict) -> (a -> Verdict -> Workflow a) -> Workflow (Outcome a)
revising n a check amend = do
  v <- check a
  if approved v
    then pure (Settled a)
    else
      if n <= 0
        then pure (Unsettled a)
        else amend a v >>= \a' -> revising (n - 1) a' check amend

revisingOn :: Int -> a -> (a -> Workflow Verdict) -> (a -> Verdict -> Workflow a) -> Workflow (Outcome a)
revisingOn n a check amend = do
  v <- check a
  case tag v of
    Approved -> pure (Settled a)
    Refused -> pure (Abandoned a)
    Objected
      | n <= 0 -> pure (Unsettled a)
      | otherwise -> amend a v >>= \a' -> revisingOn (n - 1) a' check amend

newtype World = World (forall a. Question a -> a)

data Event where
  Event :: Question a -> a -> Event

run :: World -> Workflow a -> a
run w@(World f) = \case
  Done a -> a
  Note _ p -> run w p
  Ask qs k -> run w (k (runIdentity (runAsks (Identity . f) qs)))

trace :: World -> Workflow a -> [Event]
trace w@(World f) = \case
  Done _ -> []
  Note _ p -> trace w p
  Ask qs k ->
    getConst (runAsks (\q -> Const [Event q (f q)]) qs)
      ++ trace w (k (runIdentity (runAsks (Identity . f) qs)))
