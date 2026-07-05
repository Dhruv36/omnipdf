/* Google AdSense integration (Auto ads).
 *
 * To turn on ads:
 *   1. Sign up at https://adsense.google.com and add your site's URL.
 *   2. Copy your publisher ID — it looks like: ca-pub-1234567890123456
 *   3. Paste it into ADSENSE_CLIENT below.
 *   4. Open ads.txt in the project root and replace the placeholder ID there too.
 *   5. In the AdSense dashboard, enable "Auto ads" for the site — Google then
 *      chooses ad placements automatically on every page.
 *
 * Until ADSENSE_CLIENT is filled in, no ad code loads at all. */
'use strict';

const ADSENSE_CLIENT = ''; // <-- paste your AdSense publisher ID here, e.g. 'ca-pub-1234567890123456'

if (ADSENSE_CLIENT) {
  const s = document.createElement('script');
  s.async = true;
  s.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + ADSENSE_CLIENT;
  s.crossOrigin = 'anonymous';
  document.head.appendChild(s);
}
