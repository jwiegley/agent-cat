{-# LANGUAGE OverloadedStrings #-}

-- | Inputs to a family of dialogues indexed by a Pi routing snapshot. At a
-- fixed snapshot the workflow is an ordinary Lean @Dlg A@, so its @run@ and
-- @trace@ are those of the selected dialogue, with no additional effect.
module Agentic.Routing
  ( Tier (..), tierName, tierQuestion, Routing, Panel, panelScope, panelTier, members, judge, selectPanel,
    memberParty, judgeParty, panelTiers,
  ) where

import Agentic.Workflow (Addressee, Party (..), Scope (..), model, servedBy)
import Data.Aeson (FromJSON (..), withObject, (.:))
import Data.Char (isSpace)
import Data.List (find, nubBy)
import Data.Function (on)
import Data.Map.Strict (Map)
import qualified Data.Map.Strict as M
import Data.Text (Text)
import qualified Data.Text as T

-- | One of the four ordered smart-router capability tiers, not a thinking level.
data Tier = Low | Medium | High | Super deriving (Eq, Ord, Enum, Bounded, Show)

tierName :: Tier -> Text
tierName = T.toLower . T.pack . show

-- | Consume a tier word only at the start. Preserve whitespace inside the question.
tierQuestion :: Text -> (Tier, Text)
tierQuestion input = case find ((== T.toLower word) . tierName) [minBound .. maxBound] of
  Just tier -> (tier, T.stripStart body)
  Nothing -> (Super, stripped)
  where
    stripped = T.stripStart input
    (word, body) = T.break isSpace stripped

-- | An ordered family of eligible physical model references in one session scope.
data Routing = Routing Text (Map Text [Text])

instance FromJSON Routing where
  parseJSON = withObject "session routing snapshot" $ \o -> Routing <$> o .: "scope" <*> o .: "tiers"

-- | One representative per participating provider, with a fixed same-scope judge.
data Panel = Panel { panelScope :: Text, panelTier :: Tier, members :: [Text], judge :: Text }

-- | Distinct logical parties may be served by the same physical model.
memberParty :: Text -> Party
memberParty ref = model ref `servedBy` ref

judgeParty :: Panel -> Party
judgeParty p = model "SUPER judge" `servedBy` judge p

-- | Each assignment authorizes one logical party and physical model in one tier.
-- Thinking level and draw do not change that assignment.
panelTiers :: Panel -> Map (Addressee, Maybe Text) Tier
panelTiers p = M.fromList
  [ ((partyWho who, scopeModel (partyScope who)), tier)
  | (who, tier) <- (judgeParty p, Super) : [(memberParty ref, panelTier p) | ref <- members p]
  ]

selectPanel :: Tier -> Routing -> Either Text Panel
selectPanel tier (Routing scope tiers) = do
  if scope `elem` ["work", "personal"] then Right () else Left "Unreadable smart-router scope."
  roster <- at tier
  judges <- at Super
  case (nubBy ((==) `on` provider) roster, judges) of
    ([], _) -> Left ("No eligible providers in " <> scope <> "/" <> tierName tier <> ".")
    (_, []) -> Left ("No eligible SUPER judge in " <> scope <> " scope.")
    (ms, j : _) -> Right (Panel scope tier ms j)
  where
    provider = T.takeWhile (/= '/')
    qualified ref = let (p, m) = T.breakOn "/" ref in not (T.null p || T.null (T.drop 1 m) || T.any isSpace ref)
    at t = case M.lookup (tierName t) tiers of
      Just refs | all qualified refs -> Right refs
      _ -> Left ("Invalid smart-router roster for " <> scope <> "/" <> tierName t <> ".")
