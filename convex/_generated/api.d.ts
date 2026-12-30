/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as activity from "../activity.js";
import type * as adjacentAction from "../adjacentAction.js";
import type * as articles from "../articles.js";
import type * as collect from "../collect.js";
import type * as crons from "../crons.js";
import type * as engagement from "../engagement.js";
import type * as finds from "../finds.js";
import type * as highlights from "../highlights.js";
import type * as learning from "../learning.js";
import type * as learningAction from "../learningAction.js";
import type * as lib_articleBodies from "../lib/articleBodies.js";
import type * as lib_auth from "../lib/auth.js";
import type * as lib_compressArtwork from "../lib/compressArtwork.js";
import type * as lib_devControls from "../lib/devControls.js";
import type * as lib_validators from "../lib/validators.js";
import type * as magazine from "../magazine.js";
import type * as magazineAction from "../magazineAction.js";
import type * as maintenance from "../maintenance.js";
import type * as research from "../research.js";
import type * as researchAction from "../researchAction.js";
import type * as safari from "../safari.js";
import type * as searchAction from "../searchAction.js";
import type * as searchIndex from "../searchIndex.js";
import type * as settings from "../settings.js";
import type * as xBookmarks from "../xBookmarks.js";
import type * as xBookmarksAction from "../xBookmarksAction.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  activity: typeof activity;
  adjacentAction: typeof adjacentAction;
  articles: typeof articles;
  collect: typeof collect;
  crons: typeof crons;
  engagement: typeof engagement;
  finds: typeof finds;
  highlights: typeof highlights;
  learning: typeof learning;
  learningAction: typeof learningAction;
  "lib/articleBodies": typeof lib_articleBodies;
  "lib/auth": typeof lib_auth;
  "lib/compressArtwork": typeof lib_compressArtwork;
  "lib/devControls": typeof lib_devControls;
  "lib/validators": typeof lib_validators;
  magazine: typeof magazine;
  magazineAction: typeof magazineAction;
  maintenance: typeof maintenance;
  research: typeof research;
  researchAction: typeof researchAction;
  safari: typeof safari;
  searchAction: typeof searchAction;
  searchIndex: typeof searchIndex;
  settings: typeof settings;
  xBookmarks: typeof xBookmarks;
  xBookmarksAction: typeof xBookmarksAction;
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
