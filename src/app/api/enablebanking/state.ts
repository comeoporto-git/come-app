// OAuth `state` for the Enable Banking bank-connection flow: the connect route
// stores a random value in a short-lived httpOnly cookie and sends it to the
// bank; the callback only accepts a code whose `state` matches that cookie, so a
// link crafted by someone else can't attach their bank session to the app.

export const EB_STATE_COOKIE = "eb_oauth_state";

export const EB_STATE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const, // the bank redirects back with a top-level GET
  path: "/api/enablebanking",
  maxAge: 15 * 60,
};
