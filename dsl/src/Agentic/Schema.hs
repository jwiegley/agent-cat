{-# LANGUAGE LambdaCase #-}
{-# LANGUAGE OverloadedStrings #-}

-- |
-- Module      : Agentic.Schema
-- Description : The structure of a JSON answer.
--
-- @[[Schema]]@ = a set of JSON values, the universe of
-- @model\/Agentic\/Core\/Schema.lean@. 'conforms' is the membership test, and
-- 'schemaJson' is the standard JSON Schema document that an addressee reads.
module Agentic.Schema
  ( Schema (..),
    conforms,
    decodeJson,
    schemaJson,
    renderSchema,
  )
where

import Data.Aeson (Value (..), object, (.=))
import qualified Data.Aeson as A
import qualified Data.Aeson.Key as K
import qualified Data.Aeson.KeyMap as KM
import qualified Data.ByteString.Lazy as BL
import Data.Scientific (isInteger)
import Data.Text (Text)
import qualified Data.Text.Encoding as TE

data Schema
  = SNull
  | SBool
  | SInteger
  | SNumber
  | SString
  | SArray Schema
  | -- | An object with exactly these properties, all required.
    SObject [(Text, Schema)]
  deriving (Eq, Ord, Show)

-- | Is this value a member of the schema?
conforms :: Schema -> Value -> Bool
conforms schema value = case (schema, value) of
  (SNull, Null) -> True
  (SBool, Bool _) -> True
  (SInteger, Number n) -> isInteger n
  (SNumber, Number _) -> True
  (SString, String _) -> True
  (SArray items, Array xs) -> all (conforms items) xs
  (SObject props, Object o) ->
    KM.size o == length props
      && all (\(k, s) -> maybe False (conforms s) (KM.lookup (K.fromText k) o)) props
  _ -> False

-- | @Schema.Json.decode@: the text is exactly one JSON value of the schema.
decodeJson :: Schema -> Text -> Maybe Value
decodeJson schema text = case A.decodeStrict (TE.encodeUtf8 text) of
  Just value | conforms schema value -> Just value
  _ -> Nothing

-- | The JSON Schema document for a schema.
schemaJson :: Schema -> Value
schemaJson = \case
  SNull -> ty "null"
  SBool -> ty "boolean"
  SInteger -> ty "integer"
  SNumber -> ty "number"
  SString -> ty "string"
  SArray items -> object ["type" .= ("array" :: Text), "items" .= schemaJson items]
  SObject props ->
    object
      [ "type" .= ("object" :: Text),
        "properties" .= object [K.fromText k .= schemaJson s | (k, s) <- props],
        "required" .= map fst props,
        "additionalProperties" .= False
      ]
  where
    ty :: Text -> Value
    ty t = object ["type" .= t]

renderSchema :: Schema -> Text
renderSchema = TE.decodeUtf8 . BL.toStrict . A.encode . schemaJson
