import type { SupportedLanguage } from '../shared/types.ts';

type TranslationKey =
  | 'nav.home'
  | 'nav.search'
  | 'nav.bookings'
  | 'nav.dealer'
  | 'nav.admin'
  | 'nav.signIn'
  | 'booking.confirmPay'
  | 'booking.comingSoon'
  | 'kyc.pending'
  | 'kyc.approved'
  | 'kyc.rejected';

const EN_STRINGS: Record<TranslationKey, string> = {
  'nav.home': 'Home',
  'nav.search': 'Search',
  'nav.bookings': 'Bookings',
  'nav.dealer': 'Dealer',
  'nav.admin': 'Admin',
  'nav.signIn': 'Sign in',
  'booking.confirmPay': 'Create booking & pay',
  'booking.comingSoon': 'Coming soon',
  'kyc.pending': 'Verification pending',
  'kyc.approved': 'Verified',
  'kyc.rejected': 'Needs resubmission',
};

// Placeholder scaffolds for Hindi & regional Indian languages (falling back to English until reviewed translations are supplied).
const PARTIAL_TRANSLATIONS: Partial<Record<SupportedLanguage, Partial<Record<TranslationKey, string>>>> = {
  hi: {
    'nav.home': 'होम',
    'nav.search': 'खोजें',
    'nav.bookings': 'बुकिंग',
    'nav.signIn': 'साइन इन',
  },
  ml: {
    'nav.home': 'ഹോം',
    'nav.search': 'തിരയുക',
    'nav.bookings': 'ബുക്കിംഗുകൾ',
    'nav.signIn': 'സൈൻ ഇൻ',
  },
  ta: {
    'nav.home': 'முகப்பு',
    'nav.search': 'தேடு',
    'nav.bookings': 'முன்பதிவுகள்',
  },
  kn: {
    'nav.home': 'ಮುಖಪುಟ',
    'nav.search': 'ಹುಡುಕಿ',
    'nav.bookings': 'ಬುಕಿಂಗ್‌ಗಳು',
  },
  te: {
    'nav.home': 'హోమ్',
    'nav.search': 'శోధించండి',
    'nav.bookings': 'బుకింగ్‌లు',
  },
};

export function t(key: TranslationKey, lang: SupportedLanguage = 'en'): string {
  if (lang !== 'en') {
    const localized = PARTIAL_TRANSLATIONS[lang]?.[key];
    if (localized) return localized;
  }
  return EN_STRINGS[key] || key;
}
