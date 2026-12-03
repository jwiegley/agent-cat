{-# LANGUAGE LambdaCase #-}
{-# LANGUAGE OverloadedStrings #-}

-- |
-- Module      : Agentic.Answer
-- Description : The trusted base: what the bytes of a reply mean.
--
-- Each function here is the port of the Lean definition that its comment
-- names, in @model\/Agentic\/Core\/Exec.lean@, @Text.lean@ and
-- @Question.lean@. The string entries of the frozen corpus pin every one of
-- them against the Lean oracle.
module Agentic.Answer
  ( -- * Verdicts
    Verdict (..),
    VTag (..),
    approve,
    objecting,
    tag,
    approved,
    objections,

    -- * Reading a reply
    norm,
    answerLines,
    wordsOf,
    decodeFlag,
    decodeVerdict,

    -- * Saying an answer
    sayFlag,
    sayVerdict,

    -- * Deciders
    Decider (..),
    decide,
    bare,
    fields,
    headerPaths,
    matchGlob,

    -- * Fences
    block,
  )
where

import Data.Text (Text)
import qualified Data.Text as T

-- | @[[Verdict]]@ = the monoid with zero on lists of objections, Lean's
-- @WithZero (FreeMonoid Objection)@. 'Declined' is the zero: a reviewer who
-- gave no answer. @Objections []@ is the unit, which is approval.
--
-- > approve <> v = v = v <> approve
-- > Declined <> v = Declined = v <> Declined
-- > Objections a <> Objections b = Objections (a ++ b)
data Verdict = Declined | Objections [Text]
  deriving (Eq, Ord, Show)

instance Semigroup Verdict where
  Objections a <> Objections b = Objections (a ++ b)
  _ <> _ = Declined

instance Monoid Verdict where
  mempty = approve

-- | @Verdict.approve@, the unit.
approve :: Verdict
approve = Objections []

-- | @Verdict.object@. An empty list of objections is approval.
objecting :: [Text] -> Verdict
objecting = Objections

-- | @VTag@, the finite classifier of a verdict.
data VTag = Approved | Objected | Refused
  deriving (Eq, Ord, Show, Enum, Bounded)

-- | @Verdict.tag@.
tag :: Verdict -> VTag
tag = \case
  Declined -> Refused
  Objections [] -> Approved
  Objections _ -> Objected

-- | @Verdict.approvedB@. @approved (v <> w) == (approved v && approved w)@.
approved :: Verdict -> Bool
approved v = tag v == Approved

-- | @Verdict.objections@. Approval and refusal both give @[]@.
objections :: Verdict -> [Text]
objections = \case
  Declined -> []
  Objections os -> os

isSpaceAscii :: Char -> Bool
isSpaceAscii c = c == ' ' || c == '\t' || c == '\n' || c == '\r'

lowerAscii :: Char -> Char
lowerAscii c = if c >= 'A' && c <= 'Z' then toEnum (fromEnum c + 32) else c

alphanumAscii :: Char -> Bool
alphanumAscii c = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')

trimAscii :: Text -> Text
trimAscii = T.dropWhileEnd isSpaceAscii . T.dropWhile isSpaceAscii

-- | @Exec.norm@: trim ASCII white space from both ends, then lower the ASCII
-- letters.
norm :: Text -> Text
norm = T.map lowerAscii . trimAscii

-- | @Exec.answerLines@: split on line feeds, trim each line, and drop the
-- empty lines.
answerLines :: Text -> [Text]
answerLines = filter (not . T.null) . map trimAscii . T.splitOn "\n"

-- | @Exec.words@: the maximal runs of ASCII letters and digits of @norm s@.
wordsOf :: Text -> [Text]
wordsOf = filter (not . T.null) . T.split (not . alphanumAscii) . norm

sole :: [Text] -> [Text] -> Bool
sole l = \case
  [w] -> w `elem` l
  _ -> False

-- | @Exec.decodeFlag@. A word of refusal anywhere denies, and consent must be
-- the whole reply, so the only reading that yields @Just True@ is one
-- recognized word and nothing else.
decodeFlag :: Text -> Maybe Bool
decodeFlag s
  | any (`elem` ["no", "n", "false", "reject", "rejected", "deny"]) ws = Just False
  | sole ["yes", "y", "true", "approve", "approved", "ok"] ws = Just True
  | otherwise = Nothing
  where
    ws = wordsOf s

-- | @Exec.decodeVerdict@. An empty reply declined, a reply that is one word of
-- approval approves, and every other reply objects with its lines.
decodeVerdict :: Text -> Verdict
decodeVerdict s
  | null ls = Declined
  | sole ["approve", "approved", "lgtm"] (wordsOf s) = approve
  | otherwise = Objections ls
  where
    ls = answerLines s

-- | @Report.sayFlag@.
sayFlag :: Bool -> Text
sayFlag b = if b then "yes" else "no"

-- | @Report.sayVerdict@.
sayVerdict :: Verdict -> Text
sayVerdict v = case tag v of
  Approved -> "approve"
  Refused -> "declined"
  Objected -> T.intercalate "; " (objections v)

-- | @Exec.bare@: drop the decoration characters from both ends.
bare :: Text -> Text
bare = T.dropWhileEnd deco . T.dropWhile deco
  where
    deco c = c == '`' || c == '*' || c == '_' || c == ' ' || c == '.'

-- | @Exec.fields@: the maximal runs that hold no ASCII white space.
fields :: Text -> [Text]
fields = filter (not . T.null) . T.split isSpaceAscii

-- | @Exec.headerPaths@: the fields of every diff header line.
headerPaths :: Text -> [Text]
headerPaths s = concatMap fields (filter header (answerLines s))
  where
    header l = any (`T.isPrefixOf` l) ["diff --git ", "+++ ", "--- ", "rename from ", "rename to "]

-- | @Exec.matchGlob@: @*@ matches any run and @?@ matches one character.
matchGlob :: Text -> Text -> Bool
matchGlob pat str = go (T.unpack pat) (T.unpack str)
  where
    go [] xs = null xs
    go ('*' : ps) [] = go ps []
    go ('*' : ps) (x : xs) = go ps (x : xs) || go ('*' : ps) xs
    go ('?' : ps) (_ : xs) = go ps xs
    go ('?' : _) [] = False
    go (p : ps) (x : xs) = p == x && go ps xs
    go (_ : _) [] = False

-- | @Dsl.Decider@: a pure classification of a text by literal needles.
data Decider
  = -- | The last non-empty line is one of the needles.
    LastNonEmptyLineIs
  | -- | Some line is exactly one of the needles.
    ContainsLine
  | -- | Some line begins with one of the needles.
    AnyLineStartsWith
  | -- | Some path that a diff header names matches one of the globs.
    AnyPathMatches
  deriving (Eq, Ord, Show, Enum, Bounded)

-- | @Decider.run@. Lines are compared bare and in lower case.
decide :: Decider -> [Text] -> Text -> Bool
decide d ws s = case d of
  LastNonEmptyLineIs -> case dlines of
    [] -> False
    ls -> last ls `elem` needles
  ContainsLine -> any (`elem` needles) dlines
  AnyLineStartsWith -> any (\l -> any (`T.isPrefixOf` l) needles) dlines
  AnyPathMatches -> any (\p -> any (`matchGlob` p) ws) (headerPaths s)
  where
    dlines = map (T.map lowerAscii . bare) (answerLines s)
    needles = map (T.map lowerAscii) ws

-- | @Dsl.block n b@: the text @b@ fenced under the name @n@. The closing tag of
-- the fence is escaped where it occurs in @b@.
block :: Text -> Text -> Text
block n b = "<" <> n <> ">\n" <> T.replace close ("<\\/" <> n <> ">") b <> "\n" <> close <> "\n"
  where
    close = "</" <> n <> ">"
