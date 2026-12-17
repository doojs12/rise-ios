/* Rise — site configuration.
   Everything that needs a real backend or a third-party account lives here.
   Leave a value empty and the site falls back to a working local (on-device) mode. */
window.RAISE_CONFIG = {
  brand: 'Rise',
  version: '1.0',
  engineName: 'Prism Engine 3.5',
  supportEmail: '',                     // set a real support address to show it in the footer (or via dashboard settings)
  discordInvite: '',            // e.g. 'https://discord.gg/xxxx' — hides Discord buttons when empty

  // Credits
  weeklyCredits: { free: 30, plus: 100, premium: Infinity },
  creditsPerDollar: 10,
  maxFileBytes: 1024 * 1024 * 1024,   // 1 GB on every plan

  // Payments — paste checkout links from Whop / Stripe / Lemon Squeezy.
  checkout: {
    plusMonthly: '', plusHalfYear: '', plusYearly: '',
    premiumMonthly: '', premiumHalfYear: '', premiumYearly: '',
    credits: ''                 // receives ?amount=<dollars>
  },

  // Server (Supabase). Paste your project's URL and its anon/publishable key — both are public by design.
  // Empty = on-device demo mode. On this computer the site talks to the local test server automatically.
  supabaseUrl: 'https://zladpbrpiigzbpxjnmed.supabase.co',
  supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpsYWRwYnJwaWlnemJweGpubWVkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI2OTY3NDksImV4cCI6MjEwODI3Mjc0OX0.naqQOWJP11DbDs7IfpJRS9M266y35iXolELle4AGbc8',
  authProviders: ['google'],    // sign-in buttons to show (each must be switched on in Supabase → Authentication → Providers). Email links always work.

  // Sign-in — OAuth start URLs on your backend. Empty = local demo account. (Unused once supabaseUrl is set.)
  auth: { google: '', discord: '', telegram: '' },

  // Optional backend endpoints
  statsEndpoint: '',            // GET → { videos, bytes, members, activity:[{name,ts}] }
  analyzerEndpoint: 'https://zladpbrpiigzbpxjnmed.supabase.co/functions/v1/tiktok-info',         // GET ?url=<tiktok url> → { views, likes, comments, shares, saves }
  tiktokPostEndpoint: '',       // backend that holds TikTok Content Posting API credentials

  // Public TikTok URLs to show in the "Verified in the wild" gallery
  verified: []
};

// local development: this computer talks to the local Supabase stack (`npx supabase start`), never the live one
(function (c) {
  const h = location.hostname;
  if (/[?&]demo\b/.test(location.search)) { c.supabaseUrl = ''; c.supabaseAnonKey = ''; return; } // on-device trial mode, for testing
  if ((h === 'localhost' || h === '127.0.0.1' || /^192\.168\./.test(h)) && !/[?&]demo\b/.test(location.search)) {
    c.supabaseUrl = 'http://' + h + ':54321';
    c.supabaseAnonKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
  }
})(window.RAISE_CONFIG);
