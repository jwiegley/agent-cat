{-# LANGUAGE OverloadedStrings #-}

-- | The workflows that the engine can run.
module Catalogue (Entry (..), catalogue, ToolEntry (..), tools) where

import Agentic (Fields, Script, Text, ToolScript, Workflow, send, textField)
import Control.Monad (void)
import Agentic.Routing (Panel)
import Consult (consult)
import Conversation (goal, route, workshop)
import Excerpt (excerpt)
import Harden (harden)
import Hello (hello)
import Review (review)
import Translate (translate)

-- | A catalogue entry selects a dialogue from its argument. A 'TierEntry'
-- also requires a panel from the session snapshot. Once bound, either
-- dialogue runs in the same engine. A DocumentEntry receives an unsplit
-- argument over stdin and needs isolated, tool-free model questions.
data Entry
  = Entry
      { name :: Text,
        summary :: Text,
        argument :: Text,
        build :: Text -> Workflow Text
      }
  | ScriptEntry
      { name :: Text,
        summary :: Text,
        argument :: Text,
        script :: Text -> Script ()
      }
  | DocumentEntry
      { name :: Text,
        summary :: Text,
        argument :: Text,
        buildDocument :: Text -> Workflow (Either Text Text)
      }
  | TierEntry
      { name :: Text,
        summary :: Text,
        argument :: Text,
        buildForPanel :: Panel -> Text -> Workflow (Either Text Text)
      }

-- | A model-facing tool has its own typed inputs and restricted handler.
-- No ordinary workflow is reachable as a tool by default.
data ToolEntry where
  ToolEntry :: Text -> Text -> Fields a -> (a -> ToolScript Text) -> ToolEntry

tools :: [ToolEntry]
tools = [ToolEntry "wf_excerpt" "Read the first five lines of a file through Pi." (textField "path") excerpt]

catalogue :: [Entry]
catalogue =
  [ ScriptEntry "chat" "Submit a prompt to this conversation." "prompt" (void . send),
    ScriptEntry "workshop" "Review a live reply independently and revise it." "request" workshop,
    ScriptEntry "route" "Propose a scoped model based on the conversation." "request" route,
    ScriptEntry "goal" "Plan, review and authorize up to three actions." "objective" goal,
    Entry "hello" "Name a subject, greet it, and say the greeting." "" (const hello),
    Entry "harden" "Draft a patch, review it by a panel of three, and apply it on consent." "what the patch must do" harden,
    Entry "review" "Review the uncommitted change, and save the report on consent." "what to attend to (optional)" review,
    DocumentEntry "translate" "Translate English into Persian, or Persian and Arabic into English." "text or filename" translate,
    TierEntry "consult" "Consult each provider in a tier, with a SUPER judge." "[tier] question" consult
  ]
