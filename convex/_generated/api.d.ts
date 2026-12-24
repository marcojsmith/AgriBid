/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as admin from "../admin.js";
import type * as admin_categories from "../admin/categories.js";
import type * as admin_dashboard from "../admin/dashboard.js";
import type * as admin_dashboardBusiness from "../admin/dashboardBusiness.js";
import type * as admin_dashboardReaders from "../admin/dashboardReaders.js";
import type * as admin_equipmentMetadata from "../admin/equipmentMetadata.js";
import type * as admin_faq from "../admin/faq.js";
import type * as admin_fees from "../admin/fees.js";
import type * as admin_kyc from "../admin/kyc.js";
import type * as admin_legal from "../admin/legal.js";
import type * as admin_lotAddress from "../admin/lotAddress.js";
import type * as admin_lotPayments from "../admin/lotPayments.js";
import type * as admin_lots from "../admin/lots.js";
import type * as admin_mutations from "../admin/mutations.js";
import type * as admin_platformSettings from "../admin/platformSettings.js";
import type * as admin_queries from "../admin/queries.js";
import type * as admin_registration from "../admin/registration.js";
import type * as admin_sellerBios from "../admin/sellerBios.js";
import type * as admin_sellerPayouts from "../admin/sellerPayouts.js";
import type * as admin_settings from "../admin/settings.js";
import type * as admin_settingsParts_business from "../admin/settingsParts/business.js";
import type * as admin_settingsParts_github from "../admin/settingsParts/github.js";
import type * as admin_settingsParts_read from "../admin/settingsParts/read.js";
import type * as admin_settingsParts_seo from "../admin/settingsParts/seo.js";
import type * as admin_settingsParts_systemConfig from "../admin/settingsParts/systemConfig.js";
import type * as admin_settingsParts_vat from "../admin/settingsParts/vat.js";
import type * as admin_settlementFailures from "../admin/settlementFailures.js";
import type * as admin_statistics from "../admin/statistics.js";
import type * as admin_suspension from "../admin/suspension.js";
import type * as admin_debug from "../admin_debug.js";
import type * as admin_utils from "../admin_utils.js";
import type * as auctions from "../auctions.js";
import type * as auctions_helpers from "../auctions/helpers.js";
import type * as auctions_internal from "../auctions/internal.js";
import type * as auctions_mutations_adminCrud from "../auctions/mutations/adminCrud.js";
import type * as auctions_mutations_assignment from "../auctions/mutations/assignment.js";
import type * as auctions_mutations_bidding from "../auctions/mutations/bidding.js";
import type * as auctions_mutations_create from "../auctions/mutations/create.js";
import type * as auctions_mutations_delete from "../auctions/mutations/delete.js";
import type * as auctions_mutations_consideration from "../auctions/mutations/consideration.js";
import type * as auctions_mutations_publish from "../auctions/mutations/publish.js";
import type * as auctions_mutations_update from "../auctions/mutations/update.js";
import type * as auctions_proxy_bidding from "../auctions/proxy_bidding.js";
import type * as auctions_queries from "../auctions/queries.js";
import type * as auctions_queries_admin from "../auctions/queries/admin.js";
import type * as auctions_queries_bids from "../auctions/queries/bids.js";
import type * as auctions_queries_browse from "../auctions/queries/browse.js";
import type * as auctions_queries_eventLots from "../auctions/queries/eventLots.js";
import type * as auctions_queries_events from "../auctions/queries/events.js";
import type * as auctions_queries_homeLots from "../auctions/queries/homeLots.js";
import type * as auctions_queries_index from "../auctions/queries/index.js";
import type * as auctions_queries_listings from "../auctions/queries/listings.js";
import type * as auctions_queries_lotPage from "../auctions/queries/lotPage.js";
import type * as auctions_queries_saleBuilder from "../auctions/queries/saleBuilder.js";
import type * as auctions_queries_shared from "../auctions/queries/shared.js";
import type * as auctions_saleBuilder from "../auctions/saleBuilder.js";
import type * as auctions_settlement_consideration from "../auctions/settlement/consideration.js";
import type * as auctions_settlement_draftCleanup from "../auctions/settlement/draftCleanup.js";
import type * as auctions_settlement_fees from "../auctions/settlement/fees.js";
import type * as auctions_settlement_outcomeNotices from "../auctions/settlement/outcomeNotices.js";
import type * as auctions_settlement_ranking from "../auctions/settlement/ranking.js";
import type * as auctions_settlement_settle from "../auctions/settlement/settle.js";
import type * as config from "../config.js";
import type * as constants from "../constants.js";
import type * as cronJobs from "../cronJobs.js";
import type * as cronRegistry from "../cronRegistry.js";
import type * as cronWork from "../cronWork.js";
import type * as crons from "../crons.js";
import type * as documents from "../documents.js";
import type * as documentsHttp from "../documentsHttp.js";
import type * as engagement from "../engagement.js";
import type * as errors from "../errors.js";
import type * as faq from "../faq.js";
import type * as http from "../http.js";
import type * as image_cache from "../image_cache.js";
import type * as legal from "../legal.js";
import type * as lib_auth from "../lib/auth.js";
import type * as lib_bidEligibility from "../lib/bidEligibility.js";
import type * as lib_bidGuard from "../lib/bidGuard.js";
import type * as lib_bidHistory from "../lib/bidHistory.js";
import type * as lib_bidderNumbers from "../lib/bidderNumbers.js";
import type * as lib_buyerPremium from "../lib/buyerPremium.js";
import type * as lib_buyerTotal from "../lib/buyerTotal.js";
import type * as lib_businessDays from "../lib/businessDays.js";
import type * as lib_dashboardPeriods from "../lib/dashboardPeriods.js";
import type * as lib_dashboardQueues from "../lib/dashboardQueues.js";
import type * as lib_cors from "../lib/cors.js";
import type * as lib_documentCrypto from "../lib/documentCrypto.js";
import type * as lib_documentSniff from "../lib/documentSniff.js";
import type * as lib_encryption from "../lib/encryption.js";
import type * as lib_engagementRows from "../lib/engagementRows.js";
import type * as lib_helpFaqs from "../lib/helpFaqs.js";
import type * as lib_helpTopics from "../lib/helpTopics.js";
import type * as lib_errorFingerprint from "../lib/errorFingerprint.js";
import type * as lib_errorRateLimit from "../lib/errorRateLimit.js";
import type * as lib_errorSanitization from "../lib/errorSanitization.js";
import type * as lib_githubIssueFormatting from "../lib/githubIssueFormatting.js";
import type * as lib_increment from "../lib/increment.js";
import type * as lib_jobHealth from "../lib/jobHealth.js";
import type * as lib_legalPages from "../lib/legalPages.js";
import type * as lib_legalTemplates from "../lib/legalTemplates.js";
import type * as lib_lotAddress from "../lib/lotAddress.js";
import type * as lib_lotCounters from "../lib/lotCounters.js";
import type * as lib_lotPayments from "../lib/lotPayments.js";
import type * as lib_mediaSniff from "../lib/mediaSniff.js";
import type * as lib_notify from "../lib/notify.js";
import type * as lib_lotSearchText from "../lib/lotSearchText.js";
import type * as lib_lotSpecs from "../lib/lotSpecs.js";
import type * as lib_lotVisibility from "../lib/lotVisibility.js";
import type * as lib_pagination from "../lib/pagination.js";
import type * as lib_depositRefund from "../lib/depositRefund.js";
import type * as lib_nextMinBid from "../lib/nextMinBid.js";
import type * as lib_payByReminders from "../lib/payByReminders.js";
import type * as lib_photoSizes from "../lib/photoSizes.js";
import type * as lib_photoViews from "../lib/photoViews.js";
import type * as lib_pushDelivery from "../lib/pushDelivery.js";
import type * as lib_pushToUser from "../lib/pushToUser.js";
import type * as lib_settlementFailures from "../lib/settlementFailures.js";
import type * as lib_watching from "../lib/watching.js";
import type * as lib_registration from "../lib/registration.js";
import type * as lib_provinces from "../lib/provinces.js";
import type * as lib_reserve from "../lib/reserve.js";
import type * as lib_reportReasons from "../lib/reportReasons.js";
import type * as lib_sellerSlug from "../lib/sellerSlug.js";
import type * as lib_sellerSlugs from "../lib/sellerSlugs.js";
import type * as lib_seedCounters from "../lib/seedCounters.js";
import type * as lib_sellerCommission from "../lib/sellerCommission.js";
import type * as lib_sellerLabel from "../lib/sellerLabel.js";
import type * as lib_sellerPayouts from "../lib/sellerPayouts.js";
import type * as lib_storage from "../lib/storage.js";
import type * as lib_storageReferences from "../lib/storageReferences.js";
import type * as lib_suspension from "../lib/suspension.js";
import type * as lib_text from "../lib/text.js";
import type * as lib_uploads from "../lib/uploads.js";
import type * as lib_userNames from "../lib/userNames.js";
import type * as lib_viewer from "../lib/viewer.js";
import type * as lib_wbtImport from "../lib/wbtImport.js";
import type * as lotSearch from "../lotSearch.js";
import type * as lots_mutations_helpers from "../lots/mutations/helpers.js";
import type * as lots_mutations_lifecycle from "../lots/mutations/lifecycle.js";
import type * as messages from "../messages.js";
import type * as lotPayments from "../lotPayments.js";
import type * as migrations from "../migrations.js";
import type * as myListings from "../myListings.js";
import type * as notifications from "../notifications.js";
import type * as photoBackfill from "../photoBackfill.js";
import type * as presence from "../presence.js";
import type * as push from "../push.js";
import type * as pushNode from "../pushNode.js";
import type * as profileFlags from "../profileFlags.js";
import type * as registration from "../registration.js";
import type * as reviews from "../reviews.js";
import type * as seed from "../seed.js";
import type * as seeding_access from "../seeding/access.js";
import type * as seeding_catalogue from "../seeding/catalogue.js";
import type * as seeding_clearTables from "../seeding/clearTables.js";
import type * as seeding_mockData from "../seeding/mockData.js";
import type * as seeding_mockUsers from "../seeding/mockUsers.js";
import type * as seeding_performSeed from "../seeding/performSeed.js";
import type * as seeding_records from "../seeding/records.js";
import type * as seeding_settings from "../seeding/settings.js";
import type * as sell from "../sell.js";
import type * as sellerPayouts from "../sellerPayouts.js";
import type * as sellerSales from "../sellerSales.js";
import type * as sellers from "../sellers.js";
import type * as share from "../share.js";
import type * as sitemap from "../sitemap.js";
import type * as storageCleanup from "../storageCleanup.js";
import type * as support from "../support.js";
import type * as supportHttp from "../supportHttp.js";
import type * as transport from "../transport.js";
import type * as uploadChecks from "../uploadChecks.js";
import type * as uploads from "../uploads.js";
import type * as userActivity from "../userActivity.js";
import type * as userPreferences from "../userPreferences.js";
import type * as users from "../users.js";
import type * as watchlist from "../watchlist.js";
import type * as watchAlerts from "../watchAlerts.js";
import type * as wbtDemo from "../wbtDemo.js";
import type * as wbtImport from "../wbtImport.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  admin: typeof admin;
  "admin/categories": typeof admin_categories;
  "admin/dashboard": typeof admin_dashboard;
  "admin/dashboardBusiness": typeof admin_dashboardBusiness;
  "admin/dashboardReaders": typeof admin_dashboardReaders;
  "admin/equipmentMetadata": typeof admin_equipmentMetadata;
  "admin/faq": typeof admin_faq;
  "admin/fees": typeof admin_fees;
  "admin/kyc": typeof admin_kyc;
  "admin/legal": typeof admin_legal;
  "admin/lotAddress": typeof admin_lotAddress;
  "admin/lotPayments": typeof admin_lotPayments;
  "admin/lots": typeof admin_lots;
  "admin/mutations": typeof admin_mutations;
  "admin/platformSettings": typeof admin_platformSettings;
  "admin/queries": typeof admin_queries;
  "admin/registration": typeof admin_registration;
  "admin/sellerBios": typeof admin_sellerBios;
  "admin/sellerPayouts": typeof admin_sellerPayouts;
  "admin/settings": typeof admin_settings;
  "admin/settingsParts/business": typeof admin_settingsParts_business;
  "admin/settingsParts/github": typeof admin_settingsParts_github;
  "admin/settingsParts/read": typeof admin_settingsParts_read;
  "admin/settingsParts/seo": typeof admin_settingsParts_seo;
  "admin/settingsParts/systemConfig": typeof admin_settingsParts_systemConfig;
  "admin/settingsParts/vat": typeof admin_settingsParts_vat;
  "admin/settlementFailures": typeof admin_settlementFailures;
  "admin/statistics": typeof admin_statistics;
  "admin/suspension": typeof admin_suspension;
  admin_debug: typeof admin_debug;
  admin_utils: typeof admin_utils;
  auctions: typeof auctions;
  "auctions/helpers": typeof auctions_helpers;
  "auctions/internal": typeof auctions_internal;
  "auctions/mutations/adminCrud": typeof auctions_mutations_adminCrud;
  "auctions/mutations/assignment": typeof auctions_mutations_assignment;
  "auctions/mutations/bidding": typeof auctions_mutations_bidding;
  "auctions/mutations/create": typeof auctions_mutations_create;
  "auctions/mutations/delete": typeof auctions_mutations_delete;
  "auctions/mutations/consideration": typeof auctions_mutations_consideration;
  "auctions/mutations/publish": typeof auctions_mutations_publish;
  "auctions/mutations/update": typeof auctions_mutations_update;
  "auctions/proxy_bidding": typeof auctions_proxy_bidding;
  "auctions/queries": typeof auctions_queries;
  "auctions/queries/admin": typeof auctions_queries_admin;
  "auctions/queries/bids": typeof auctions_queries_bids;
  "auctions/queries/browse": typeof auctions_queries_browse;
  "auctions/queries/eventLots": typeof auctions_queries_eventLots;
  "auctions/queries/events": typeof auctions_queries_events;
  "auctions/queries/homeLots": typeof auctions_queries_homeLots;
  "auctions/queries/index": typeof auctions_queries_index;
  "auctions/queries/listings": typeof auctions_queries_listings;
  "auctions/queries/lotPage": typeof auctions_queries_lotPage;
  "auctions/queries/saleBuilder": typeof auctions_queries_saleBuilder;
  "auctions/queries/shared": typeof auctions_queries_shared;
  "auctions/saleBuilder": typeof auctions_saleBuilder;
  "auctions/settlement/consideration": typeof auctions_settlement_consideration;
  "auctions/settlement/draftCleanup": typeof auctions_settlement_draftCleanup;
  "auctions/settlement/fees": typeof auctions_settlement_fees;
  "auctions/settlement/outcomeNotices": typeof auctions_settlement_outcomeNotices;
  "auctions/settlement/ranking": typeof auctions_settlement_ranking;
  "auctions/settlement/settle": typeof auctions_settlement_settle;
  config: typeof config;
  constants: typeof constants;
  cronJobs: typeof cronJobs;
  cronRegistry: typeof cronRegistry;
  cronWork: typeof cronWork;
  crons: typeof crons;
  documents: typeof documents;
  documentsHttp: typeof documentsHttp;
  engagement: typeof engagement;
  errors: typeof errors;
  faq: typeof faq;
  http: typeof http;
  image_cache: typeof image_cache;
  legal: typeof legal;
  "lib/auth": typeof lib_auth;
  "lib/bidEligibility": typeof lib_bidEligibility;
  "lib/bidGuard": typeof lib_bidGuard;
  "lib/bidHistory": typeof lib_bidHistory;
  "lib/bidderNumbers": typeof lib_bidderNumbers;
  "lib/buyerPremium": typeof lib_buyerPremium;
  "lib/buyerTotal": typeof lib_buyerTotal;
  "lib/businessDays": typeof lib_businessDays;
  "lib/dashboardPeriods": typeof lib_dashboardPeriods;
  "lib/dashboardQueues": typeof lib_dashboardQueues;
  "lib/cors": typeof lib_cors;
  "lib/documentCrypto": typeof lib_documentCrypto;
  "lib/documentSniff": typeof lib_documentSniff;
  "lib/encryption": typeof lib_encryption;
  "lib/engagementRows": typeof lib_engagementRows;
  "lib/helpFaqs": typeof lib_helpFaqs;
  "lib/helpTopics": typeof lib_helpTopics;
  "lib/errorFingerprint": typeof lib_errorFingerprint;
  "lib/errorRateLimit": typeof lib_errorRateLimit;
  "lib/errorSanitization": typeof lib_errorSanitization;
  "lib/githubIssueFormatting": typeof lib_githubIssueFormatting;
  "lib/increment": typeof lib_increment;
  "lib/jobHealth": typeof lib_jobHealth;
  "lib/legalPages": typeof lib_legalPages;
  "lib/legalTemplates": typeof lib_legalTemplates;
  "lib/lotAddress": typeof lib_lotAddress;
  "lib/lotCounters": typeof lib_lotCounters;
  "lib/lotPayments": typeof lib_lotPayments;
  "lib/mediaSniff": typeof lib_mediaSniff;
  "lib/notify": typeof lib_notify;
  "lib/lotSearchText": typeof lib_lotSearchText;
  "lib/lotSpecs": typeof lib_lotSpecs;
  "lib/lotVisibility": typeof lib_lotVisibility;
  "lib/pagination": typeof lib_pagination;
  "lib/depositRefund": typeof lib_depositRefund;
  "lib/nextMinBid": typeof lib_nextMinBid;
  "lib/payByReminders": typeof lib_payByReminders;
  "lib/photoSizes": typeof lib_photoSizes;
  "lib/photoViews": typeof lib_photoViews;
  "lib/pushDelivery": typeof lib_pushDelivery;
  "lib/pushToUser": typeof lib_pushToUser;
  "lib/settlementFailures": typeof lib_settlementFailures;
  "lib/watching": typeof lib_watching;
  "lib/registration": typeof lib_registration;
  "lib/provinces": typeof lib_provinces;
  "lib/reserve": typeof lib_reserve;
  "lib/reportReasons": typeof lib_reportReasons;
  "lib/sellerSlug": typeof lib_sellerSlug;
  "lib/sellerSlugs": typeof lib_sellerSlugs;
  "lib/seedCounters": typeof lib_seedCounters;
  "lib/sellerCommission": typeof lib_sellerCommission;
  "lib/sellerLabel": typeof lib_sellerLabel;
  "lib/sellerPayouts": typeof lib_sellerPayouts;
  "lib/storage": typeof lib_storage;
  "lib/storageReferences": typeof lib_storageReferences;
  "lib/suspension": typeof lib_suspension;
  "lib/text": typeof lib_text;
  "lib/uploads": typeof lib_uploads;
  "lib/userNames": typeof lib_userNames;
  "lib/viewer": typeof lib_viewer;
  "lib/wbtImport": typeof lib_wbtImport;
  lotSearch: typeof lotSearch;
  "lots/mutations/helpers": typeof lots_mutations_helpers;
  "lots/mutations/lifecycle": typeof lots_mutations_lifecycle;
  messages: typeof messages;
  lotPayments: typeof lotPayments;
  migrations: typeof migrations;
  myListings: typeof myListings;
  notifications: typeof notifications;
  photoBackfill: typeof photoBackfill;
  presence: typeof presence;
  push: typeof push;
  pushNode: typeof pushNode;
  profileFlags: typeof profileFlags;
  registration: typeof registration;
  reviews: typeof reviews;
  seed: typeof seed;
  "seeding/access": typeof seeding_access;
  "seeding/catalogue": typeof seeding_catalogue;
  "seeding/clearTables": typeof seeding_clearTables;
  "seeding/mockData": typeof seeding_mockData;
  "seeding/mockUsers": typeof seeding_mockUsers;
  "seeding/performSeed": typeof seeding_performSeed;
  "seeding/records": typeof seeding_records;
  "seeding/settings": typeof seeding_settings;
  sell: typeof sell;
  sellerPayouts: typeof sellerPayouts;
  sellerSales: typeof sellerSales;
  sellers: typeof sellers;
  share: typeof share;
  sitemap: typeof sitemap;
  storageCleanup: typeof storageCleanup;
  support: typeof support;
  supportHttp: typeof supportHttp;
  transport: typeof transport;
  uploadChecks: typeof uploadChecks;
  uploads: typeof uploads;
  userActivity: typeof userActivity;
  userPreferences: typeof userPreferences;
  users: typeof users;
  watchlist: typeof watchlist;
  watchAlerts: typeof watchAlerts;
  wbtDemo: typeof wbtDemo;
  wbtImport: typeof wbtImport;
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
