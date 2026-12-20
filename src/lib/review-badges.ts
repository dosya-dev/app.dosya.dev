/**
 * Review-site badges and store scores shown on the sign-in page.
 *
 * The badge images are the sites' own, copied into public/badges/reviews/ from
 * their badge services (SourceForge's SF Tag, id 4140801, variants sf / tbs /
 * sd; G2's reviews widget). Copied, not hot-linked, so the sign-in page sends
 * no request to a review site.
 *
 * Store scores mirror src/lib/ratings.ts on the marketing site: update both
 * together when the dashboards move. Display only, never structured data.
 */

export interface ReviewBadge {
  id: 'sourceforge' | 'top-business-software' | 'slashdot' | 'g2';
  /** Site name, used in the image's alt text. */
  site: string;
  href: string;
  src: string;
  width: number;
  height: number;
  /** The G2 widget is a rectangle and wants rounded corners; the hexagons don't. */
  rounded?: boolean;
}

export const REVIEW_BADGES: readonly ReviewBadge[] = [
  { id: 'sourceforge', site: 'SourceForge', href: 'https://sourceforge.net/software/product/dosya.dev/', src: '/badges/reviews/sourceforge.svg', width: 84, height: 96 },
  { id: 'top-business-software', site: 'Top Business Software', href: 'https://topbusinesssoftware.com/products/dosya.dev/reviews/', src: '/badges/reviews/top-business-software.svg', width: 96, height: 96 },
  { id: 'slashdot', site: 'Slashdot', href: 'https://slashdot.org/software/p/dosya.dev/', src: '/badges/reviews/slashdot.svg', width: 86, height: 96 },
  { id: 'g2', site: 'G2', href: 'https://www.g2.com/products/dosya-cloud-storage/reviews', src: '/badges/reviews/g2.png', width: 184, height: 92, rounded: true },
];

export interface StoreScore {
  id: 'app-store' | 'google-play';
  name: string;
  /** One decimal, as a string so "5.0" keeps its zero. */
  score: string;
  href: string;
  src: string;
  width: number;
}

export const STORE_SCORES: readonly StoreScore[] = [
  { id: 'app-store', name: 'App Store', score: '4.8', href: 'https://apps.apple.com/app/id6796702157', src: '/badges/appstore.svg', width: 108 },
  { id: 'google-play', name: 'Google Play', score: '5.0', href: 'https://play.google.com/store/apps/details?id=dev.dosya', src: '/badges/googleplay.svg', width: 122 },
];
