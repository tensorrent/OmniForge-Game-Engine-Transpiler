// Deploy-time settings for the OmniForge site. The public GitHub Pages site runs in the browser
// only, so no backend address is kept here. To point a deployment at a backend, run
//   node scripts/set_api_base.mjs https://api.example.org --env production
// and do not commit the result if the address is private.
window.OMNIFORGE_CONFIG = window.SPROUT_SPRZ_CONFIG = {
  environment: "static",
  apiBaseUrl: "",
  stagingApiBaseUrl: "",
  localApiBaseUrl: "",
  // Player site (play/, convert/, support/). Google sign-in shows only once an OAuth web client id
  // is set here. With no endpoints, the waitlist and ticket forms open an email to contactEmail.
  googleClientId: "",
  waitlistEndpoint: "",
  ticketEndpoint: "",
  // Base address of the account-saves API (for example https://omniforge.tensorrent.com/api). Empty: saves stay in the browser.
  accountApi: "",
  contactEmail: "info@koba42.com"
};
