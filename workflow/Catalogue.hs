{-# LANGUAGE OverloadedStrings #-}

-- | The workflows that the engine can run.
module Catalogue (Entry (..), catalogue) where

import Agentic (Script, Text, Workflow, send)
import Control.Monad (void)
import Agentic.Routing (Panel)
import Consult (consult)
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

catalogue :: [Entry]
catalogue =
  [ ScriptEntry "chat" "Submit a prompt to this conversation." "prompt" (void . send),
    Entry "hello" "Name a subject, greet it, and say the greeting." "" (const hello),
    Entry "harden" "Draft a patch, review it by a panel of three, and apply it on consent." "what the patch must do" harden,
    Entry "review" "Review the uncommitted change, and save the report on consent." "what to attend to (optional)" review,
    DocumentEntry "translate" "Translate English into Persian, or Persian and Arabic into English." "text or filename" translate,
    TierEntry "consult" "Consult each provider in a tier, with a SUPER judge." "[tier] question" consult
  ]
