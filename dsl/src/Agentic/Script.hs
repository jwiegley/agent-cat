{-# LANGUAGE GADTs #-}
{-# LANGUAGE RankNTypes #-}
{-# LANGUAGE TypeFamilies #-}

-- | A finite dialogue interpreted by the two morphisms of
-- Agentic.Core.Script: embed for ordinary workflows, exchange for live
-- requests. The algebra, not the author, owns the host and the history.
module Agentic.Script where

import Agentic.Workflow (Asking (..), Workflow)
import Control.Monad (ap, liftM)
import Control.Monad.Trans.Class (lift)
import Control.Monad.Trans.State.Strict (StateT)
import Data.Aeson (Value)
import Data.Text (Text)

-- | The authority of a command, as distinct from an executing Pi tool.
data InCommand

-- | The authority of a nested call with a Pi-issued parent tool call id.
data InTool

-- | The current selection and measured context size. A missing measurement
-- is not a zero, for example just after compaction.
data Context = Context
  { currentModel :: Maybe Text,
    contextTokens :: Maybe Int,
    contextWindow :: Maybe Int,
    recentMessages :: [Message]
  } deriving (Eq, Show)

-- | The visible text of a user or assistant message, without private reasoning.
data Message = UserMessage Text | AssistantMessage Text deriving (Eq, Show)

-- | A successful checked tool result, including its structured details.
data ToolReply = ToolReply {toolText :: Text, toolDetails :: Value} deriving (Eq, Show)

-- | Live requests indexed by the authority of their caller and their reply.
data Live scope a where
  Send :: Text -> Live InCommand Text
  QuestionForm :: Form a -> Live InCommand a
  Inspect :: Live InCommand Context
  Models :: Live InCommand [Text]
  SelectModel :: Text -> Live InCommand ()
  Tools :: Live InTool [Text]
  CallTool :: Text -> Value -> Live InTool ToolReply

-- | A choice of reply set for an operator question.
data Form a where
  YesNo :: Text -> Form Bool
  Choose :: Text -> [Text] -> Form Text
  ChooseMany :: Text -> [Text] -> Form [Text]
  LongForm :: Text -> Form Text

-- | The fold of a script into any monad interpreting the two actions.
newtype Program scope a = Program
  { interpretProgram :: forall m. Monad m =>
      (forall x. Workflow x -> m x) -> (forall x. Live scope x -> m x) -> m a
  }

-- | A dialogue allowed to submit a prompt in the current conversation.
type Script = Program InCommand

-- | A tool callback can call permitted tools, but cannot await its parent turn.
type ToolScript = Program InTool

-- | D5: private state over an interaction. Pi state is observed on demand,
-- never cached here. Use 'lift' to interleave conversational actions.
type SessionT = StateT

context :: SessionT s Script Context
context = lift (exchange Inspect)

availableModels :: SessionT s Script [Text]
availableModels = lift (exchange Models)

-- | Change the actual selection or stop without submitting to a fallback.
selectModel :: Text -> SessionT s Script ()
selectModel = lift . exchange . SelectModel

availableTools :: SessionT s ToolScript [Text]
availableTools = lift (exchange Tools)

-- | Run through Pi's validation and permission hooks. A failed call stops.
callTool :: Text -> Value -> SessionT s ToolScript ToolReply
callTool name args = lift (exchange (CallTool name args))

instance Functor (Program scope) where
  fmap = liftM

instance Applicative (Program scope) where
  pure a = Program (\_ _ -> pure a)
  (<*>) = ap

-- | D4: interpret (p >>= k) = interpret p >>= interpret . k.
instance Monad (Program scope) where
  Program p >>= k = Program $ \old live -> do
    a <- p old live
    interpretProgram (k a) old live

-- | D1–D2: interpret (embed w) = old w. Preserve the whole group structure.
embed :: Workflow a -> Script a
embed w = Program (\old _ -> old w)

-- | D3: interpret (exchange q) = live q. Never consult the ordinary table.
exchange :: Live scope a -> Program scope a
exchange q = Program (\_ live -> live q)

-- | Submit the words themselves and receive the final assistant text.
send :: Text -> Script Text
send = exchange . Send

instance Asking Form where
  type Dialogue Form = Script
  ask = exchange . QuestionForm

yesNo :: Text -> Form Bool
yesNo = YesNo

choose :: Text -> [Text] -> Form Text
choose = Choose

chooseMany :: Text -> [Text] -> Form [Text]
chooseMany = ChooseMany

longForm :: Text -> Form Text
longForm = LongForm
