/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as auth from "../auth.js";
import type * as crons from "../crons.js";
import type * as http from "../http.js";
import type * as ia_voice from "../ia/voice.js";
import type * as memories from "../memories.js";
import type * as model_access from "../model/access.js";
import type * as model_cards from "../model/cards.js";
import type * as model_dates from "../model/dates.js";
import type * as model_geo from "../model/geo.js";
import type * as model_legacySync from "../model/legacySync.js";
import type * as model_links from "../model/links.js";
import type * as model_medias from "../model/medias.js";
import type * as model_news from "../model/news.js";
import type * as model_people from "../model/people.js";
import type * as model_random from "../model/random.js";
import type * as model_remove from "../model/remove.js";
import type * as model_settings from "../model/settings.js";
import type * as model_shares from "../model/shares.js";
import type * as model_text from "../model/text.js";
import type * as model_twins from "../model/twins.js";
import type * as model_validators from "../model/validators.js";
import type * as moments from "../moments.js";
import type * as persons from "../persons.js";
import type * as places from "../places.js";
import type * as scripts_addStatusCompleted from "../scripts/addStatusCompleted.js";
import type * as scripts_compressAllImages from "../scripts/compressAllImages.js";
import type * as things from "../things.js";
import type * as uploads from "../uploads.js";
import type * as users from "../users.js";
import type * as utils_images from "../utils/images.js";
import type * as utils_r2 from "../utils/r2.js";
import type * as utils_requireAuth from "../utils/requireAuth.js";
import type * as v2_ai from "../v2/ai.js";
import type * as v2_anniversaries from "../v2/anniversaries.js";
import type * as v2_collections from "../v2/collections.js";
import type * as v2_contexts from "../v2/contexts.js";
import type * as v2_exchanges from "../v2/exchanges.js";
import type * as v2_explore from "../v2/explore.js";
import type * as v2_files from "../v2/files.js";
import type * as v2_links from "../v2/links.js";
import type * as v2_masked from "../v2/masked.js";
import type * as v2_maskedCode from "../v2/maskedCode.js";
import type * as v2_me from "../v2/me.js";
import type * as v2_medias from "../v2/medias.js";
import type * as v2_migrations from "../v2/migrations.js";
import type * as v2_moments from "../v2/moments.js";
import type * as v2_people from "../v2/people.js";
import type * as v2_push from "../v2/push.js";
import type * as v2_pushSender from "../v2/pushSender.js";
import type * as v2_sharing from "../v2/sharing.js";
import type * as v2_sheets from "../v2/sheets.js";
import type * as v2_stories from "../v2/stories.js";
import type * as v2_suggest from "../v2/suggest.js";
import type * as validators from "../validators.js";
import type * as voiceServer from "../voiceServer.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  auth: typeof auth;
  crons: typeof crons;
  http: typeof http;
  "ia/voice": typeof ia_voice;
  memories: typeof memories;
  "model/access": typeof model_access;
  "model/cards": typeof model_cards;
  "model/dates": typeof model_dates;
  "model/geo": typeof model_geo;
  "model/legacySync": typeof model_legacySync;
  "model/links": typeof model_links;
  "model/medias": typeof model_medias;
  "model/news": typeof model_news;
  "model/people": typeof model_people;
  "model/random": typeof model_random;
  "model/remove": typeof model_remove;
  "model/settings": typeof model_settings;
  "model/shares": typeof model_shares;
  "model/text": typeof model_text;
  "model/twins": typeof model_twins;
  "model/validators": typeof model_validators;
  moments: typeof moments;
  persons: typeof persons;
  places: typeof places;
  "scripts/addStatusCompleted": typeof scripts_addStatusCompleted;
  "scripts/compressAllImages": typeof scripts_compressAllImages;
  things: typeof things;
  uploads: typeof uploads;
  users: typeof users;
  "utils/images": typeof utils_images;
  "utils/r2": typeof utils_r2;
  "utils/requireAuth": typeof utils_requireAuth;
  "v2/ai": typeof v2_ai;
  "v2/anniversaries": typeof v2_anniversaries;
  "v2/collections": typeof v2_collections;
  "v2/contexts": typeof v2_contexts;
  "v2/exchanges": typeof v2_exchanges;
  "v2/explore": typeof v2_explore;
  "v2/files": typeof v2_files;
  "v2/links": typeof v2_links;
  "v2/masked": typeof v2_masked;
  "v2/maskedCode": typeof v2_maskedCode;
  "v2/me": typeof v2_me;
  "v2/medias": typeof v2_medias;
  "v2/migrations": typeof v2_migrations;
  "v2/moments": typeof v2_moments;
  "v2/people": typeof v2_people;
  "v2/push": typeof v2_push;
  "v2/pushSender": typeof v2_pushSender;
  "v2/sharing": typeof v2_sharing;
  "v2/sheets": typeof v2_sheets;
  "v2/stories": typeof v2_stories;
  "v2/suggest": typeof v2_suggest;
  validators: typeof validators;
  voiceServer: typeof voiceServer;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
