{-# LANGUAGE DerivingStrategies #-}
{-# LANGUAGE GeneralizedNewtypeDeriving #-}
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
    jsonText,
    Fields,
    textField,
    textListField,
    schemaOf,
    project,
  )
where

import Control.Arrow (Kleisli (..))
import Data.Aeson (Value (..), object, (.:), (.=))
import qualified Data.Aeson as A
import qualified Data.Aeson.Key as K
import qualified Data.Aeson.KeyMap as KM
import Data.Aeson.Types (Parser, parseMaybe)
import qualified Data.ByteString.Lazy as BL
import Data.Functor.Compose (Compose (..))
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

-- | An ordered product of required object fields, as in Lean's
-- @Schema.Shape.El@, together with a function of their values. Give each
-- property a distinct name. The pair applicative appends property lists, and
-- the 'Kleisli' applicative reads every field from the same object.
newtype Fields a = Fields (Compose ((,) [(Text, Schema)]) (Kleisli Parser A.Object) a)
  deriving newtype (Functor, Applicative)

field :: A.FromJSON a => Schema -> Text -> Fields a
field s name = Fields (Compose ([(name, s)], Kleisli (.: K.fromText name)))

-- | A required JSON string, read as text.
textField :: Text -> Fields Text
textField = field SString

-- | A required array of JSON strings, read in array order.
textListField :: Text -> Fields [Text]
textListField = field (SArray SString)

-- | The exact object schema, with properties in applicative order.
schemaOf :: Fields a -> Schema
schemaOf (Fields (Compose (props, _))) = SObject props

-- | Read the declared fields of an object. This projection does not check
-- for extra properties. The structured question's decoder checks the schema.
project :: Fields a -> Value -> Maybe a
project (Fields (Compose (_, reader))) = parseMaybe (A.withObject "record" (runKleisli reader))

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
renderSchema = jsonText . schemaJson

-- | The UTF-8 JSON encoding of a value, as text for an authored prompt.
--
-- > TE.encodeUtf8 (jsonText a) = BL.toStrict (A.encode a)
jsonText :: A.ToJSON a => a -> Text
jsonText = TE.decodeUtf8 . BL.toStrict . A.encode
