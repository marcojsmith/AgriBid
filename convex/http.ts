import { httpRouter } from "convex/server";

import { publicApi } from "./publicApiHttp";
import { downloadTicketPhoto, uploadTicket } from "./supportHttp";
import {
  documentPreflight,
  downloadDocument,
  uploadDocument,
} from "./documentsHttp";

export { addCorsHeaders, getCorsHeaders } from "./lib/cors";

const http = httpRouter();

http.route({
  path: "/documents/upload",
  method: "POST",
  handler: uploadDocument,
});
http.route({
  path: "/documents/upload",
  method: "OPTIONS",
  handler: documentPreflight,
});
http.route({
  path: "/documents/file",
  method: "GET",
  handler: downloadDocument,
});
http.route({
  path: "/documents/file",
  method: "OPTIONS",
  handler: documentPreflight,
});

http.route({ path: "/tickets/upload", method: "POST", handler: uploadTicket });
http.route({
  path: "/tickets/upload",
  method: "OPTIONS",
  handler: documentPreflight,
});
http.route({
  path: "/tickets/photo",
  method: "GET",
  handler: downloadTicketPhoto,
});
http.route({
  path: "/tickets/photo",
  method: "OPTIONS",
  handler: documentPreflight,
});

// The read API, keyed and for servers only (ADR 0053).
http.route({ pathPrefix: "/v1/", method: "GET", handler: publicApi });

export default http;
