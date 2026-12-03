{-# LANGUAGE LambdaCase #-}
{-# LANGUAGE OverloadedStrings #-}

module Agentic.Answer
  ( Verdict (..),
    VTag (..),
    approve,
    objecting,
    tag,
    approved,
    objections,

    norm,
    answerLines,
    wordsOf,
    decodeFlag,
    decodeVerdict,

    sayFlag,
    sayVerdict,

    Decider (..),
    decide,
    bare,
    fields,
    headerPaths,
    matchGlob,

    block,
  )
where

import Data.Text (Text)
import qualified Data.Text as T

data Verdict = Declined | Objections [Text]
  deriving (Eq, Ord, Show)

instance Semigroup Verdict where
  Objections a <> Objections b = Objections (a ++ b)
  _ <> _ = Declined

instance Monoid Verdict where
  mempty = approve

approve :: Verdict
approve = Objections []

objecting :: [Text] -> Verdict
objecting = Objections

data VTag = Approved | Objected | Refused
  deriving (Eq, Ord, Show, Enum, Bounded)

tag :: Verdict -> VTag
tag = \case
  Declined -> Refused
  Objections [] -> Approved
  Objections _ -> Objected

approved :: Verdict -> Bool
approved v = tag v == Approved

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

norm :: Text -> Text
norm = T.map lowerAscii . trimAscii

answerLines :: Text -> [Text]
answerLines = filter (not . T.null) . map trimAscii . T.splitOn "\n"

wordsOf :: Text -> [Text]
wordsOf = filter (not . T.null) . T.split (not . alphanumAscii) . norm

sole :: [Text] -> [Text] -> Bool
sole l = \case
  [w] -> w `elem` l
  _ -> False

decodeFlag :: Text -> Maybe Bool
decodeFlag s
  | any (`elem` ["no", "n", "false", "reject", "rejected", "deny"]) ws = Just False
  | sole ["yes", "y", "true", "approve", "approved", "ok"] ws = Just True
  | otherwise = Nothing
  where
    ws = wordsOf s

decodeVerdict :: Text -> Verdict
decodeVerdict s
  | null ls = Declined
  | sole ["approve", "approved", "lgtm"] (wordsOf s) = approve
  | otherwise = Objections ls
  where
    ls = answerLines s

sayFlag :: Bool -> Text
sayFlag b = if b then "yes" else "no"

sayVerdict :: Verdict -> Text
sayVerdict v = case tag v of
  Approved -> "approve"
  Refused -> "declined"
  Objected -> T.intercalate "; " (objections v)

bare :: Text -> Text
bare = T.dropWhileEnd deco . T.dropWhile deco
  where
    deco c = c == '`' || c == '*' || c == '_' || c == ' ' || c == '.'

fields :: Text -> [Text]
fields = filter (not . T.null) . T.split isSpaceAscii

headerPaths :: Text -> [Text]
headerPaths s = concatMap fields (filter header (answerLines s))
  where
    header l = any (`T.isPrefixOf` l) ["diff --git ", "+++ ", "--- ", "rename from ", "rename to "]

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

data Decider
  = LastNonEmptyLineIs
  | ContainsLine
  | AnyLineStartsWith
  | AnyPathMatches
  deriving (Eq, Ord, Show, Enum, Bounded)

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

block :: Text -> Text -> Text
block n b = "<" <> n <> ">\n" <> T.replace close ("<\\/" <> n <> ">") b <> "\n" <> close <> "\n"
  where
    close = "</" <> n <> ">"
