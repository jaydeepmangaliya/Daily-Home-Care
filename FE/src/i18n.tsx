import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

export type Lang = 'en' | 'hi' | 'gu';

// Single source of truth for caregiver terminology (change here to rename across the entire app).
// NOTE: Hindi and Gujarati placeholders below are marked NEEDS NATIVE REVIEW before launch.
export const TERMS = {
  caregiver: {
    en: 'Caregiver',
    hi: 'केयरगिवर', // NEEDS NATIVE REVIEW
    gu: 'કેરગીવર', // NEEDS NATIVE REVIEW
  },
  caregivers: {
    en: 'Caregivers',
    hi: 'केयरगिवर', // NEEDS NATIVE REVIEW
    gu: 'કેરગીવર', // NEEDS NATIVE REVIEW
  },
  caregiverPartner: {
    en: 'Care Partner',
    hi: 'केयर पार्टनर', // NEEDS NATIVE REVIEW
    gu: 'કેર પાર્ટનર', // NEEDS NATIVE REVIEW
  },
} as const;

const cg = TERMS.caregiver;
const cgs = TERMS.caregivers;
const cp = TERMS.caregiverPartner;

const dict = {
  'term.caregiver': { en: cg.en, hi: cg.hi, gu: cg.gu },
  'term.caregivers': { en: cgs.en, hi: cgs.hi, gu: cgs.gu },
  'term.caregiverPartner': { en: cp.en, hi: cp.hi, gu: cp.gu },
  welcomeCarePartner: {
    en: `Welcome, ${cp.en}`,
    hi: `स्वागत है, ${cp.hi}`, // NEEDS NATIVE REVIEW
    gu: `સ્વાગત છે, ${cp.gu}`, // NEEDS NATIVE REVIEW
  },
  appName: { en: 'DailyHomeCare', hi: 'डेलीहोमकेयर', gu: 'ડેલીહોમકેર' },
  tagline: { en: `Verified ${cgs.en.toLowerCase()} at your home`, hi: `आपके घर पर भरोसेमंद ${cg.hi}`, gu: `તમારા ઘરે ભરોસાપાત્ર ${cg.gu}` },
  phone: { en: 'Mobile number', hi: 'मोबाइल नंबर', gu: 'મોબાઇલ નંબર' },
  sendOtp: { en: 'Send OTP', hi: 'OTP भेजें', gu: 'OTP મોકલો' },
  enterOtp: { en: 'Enter the 6-digit OTP', hi: '6 अंकों का OTP डालें', gu: '6 અંકનો OTP નાખો' },
  verify: { en: 'Verify and continue', hi: 'जाँचें और आगे बढ़ें', gu: 'ચકાસો અને આગળ વધો' },
  consent: {
    en: 'I agree to the Terms and Privacy Policy, and to my health data being used to arrange care.',
    hi: 'मैं नियम व गोपनीयता नीति और देखभाल की व्यवस्था के लिए अपने स्वास्थ्य डेटा के उपयोग से सहमत हूँ।',
    gu: 'હું શરતો અને ગોપનીયતા નીતિ તથા સંભાળની વ્યવસ્થા માટે મારા આરોગ્ય ડેટાના ઉપયોગ સાથે સહમત છું.',
  },
  consentNeeded: { en: 'Please tick the box to continue', hi: 'आगे बढ़ने के लिए बॉक्स पर टिक करें', gu: 'આગળ વધવા માટે બોક્સ પર ટિક કરો' },
  devOtp: { en: 'Development mode: your OTP is', hi: 'डेवलपमेंट मोड: आपका OTP है', gu: 'ડેવલપમેન્ટ મોડ: તમારો OTP છે' },
  chooseRole: { en: 'Who are you?', hi: 'आप कौन हैं?', gu: 'તમે કોણ છો?' },
  rolePatient: { en: 'I need care', hi: 'मुझे देखभाल चाहिए', gu: 'મને સંભાળ જોઈએ છે' },
  roleFamily: { en: 'I book for my parents', hi: 'मैं अपने माता-पिता के लिए बुक करता/करती हूँ', gu: 'હું મારા માતા-પિતા માટે બુક કરું છું' },
  roleCarer: { en: `I am a ${cp.en}`, hi: `मैं ${cp.hi} हूँ`, gu: `હું ${cp.gu} છું` },
  carerSoon: { en: `${cp.en} registration is coming soon.`, hi: `${cp.hi} पंजीकरण जल्द आ रहा है।`, gu: `${cp.gu} નોંધણી ટૂંક સમયમાં આવી રહી છે.` },
  findCarer: { en: `Find a ${cg.en.toLowerCase()}`, hi: `${cg.hi} खोजें`, gu: `${cg.gu} શોધો` },
  service: { en: 'Service', hi: 'सेवा', gu: 'સેવા' },
  address: { en: 'Address', hi: 'पता', gu: 'સરનામું' },
  addAddress: { en: 'Add address', hi: 'पता जोड़ें', gu: 'સરનામું ઉમેરો' },
  saveAddress: { en: 'Save address', hi: 'पता सहेजें', gu: 'સરનામું સાચવો' },
  addressLine: { en: 'House / street', hi: 'मकान / गली', gu: 'મકાન / શેરી' },
  area: { en: 'Your area', hi: 'आपका क्षेत्र', gu: 'તમારો વિસ્તાર' },
  useLocation: { en: 'Use my location', hi: 'मेरी लोकेशन का उपयोग करें', gu: 'મારું લોકેશન વાપરો' },
  dateTime: { en: 'Date and time', hi: 'तारीख और समय', gu: 'તારીખ અને સમય' },
  duration: { en: 'Duration', hi: 'अवधि', gu: 'સમયગાળો' },
  hours: { en: 'hours', hi: 'घंटे', gu: 'કલાક' },
  emergency: { en: `Emergency: ${cg.en.toLowerCase()} within 30 minutes`, hi: `आपातकाल: 30 मिनट में ${cg.hi}`, gu: `કટોકટી: 30 મિનિટમાં ${cg.gu}` },
  emergencyNote: { en: `Higher price applies. Only ${cgs.en.toLowerCase()} who are online now are shown.`, hi: `अधिक कीमत लागू होगी। केवल अभी ऑनलाइन ${cg.hi} दिखेंगे।`, gu: `વધુ કિંમત લાગુ પડશે. ફક્ત હાલ ઓનલાઇન ${cg.gu} દેખાશે.` },
  search: { en: 'Search', hi: 'खोजें', gu: 'શોધો' },
  searching: { en: 'Searching…', hi: 'खोज रहे हैं…', gu: 'શોધી રહ્યા છીએ…' },
  sortNearest: { en: 'Nearest', hi: 'सबसे पास', gu: 'સૌથી નજીક' },
  sortRating: { en: 'Top rated', hi: 'सर्वश्रेष्ठ रेटिंग', gu: 'શ્રેષ્ઠ રેટિંગ' },
  sortPrice: { en: 'Lowest price', hi: 'सबसे कम कीमत', gu: 'સૌથી ઓછી કિંમત' },
  filters: { en: 'Filters', hi: 'फ़िल्टर', gu: 'ફિલ્ટર' },
  any: { en: 'Any', hi: 'कोई भी', gu: 'કોઈપણ' },
  female: { en: 'Female', hi: 'महिला', gu: 'સ્ત્રી' },
  male: { en: 'Male', hi: 'पुरुष', gu: 'પુરુષ' },
  gender: { en: `${cg.en} gender`, hi: `${cg.hi} का लिंग`, gu: `${cg.gu}ની જાતિ` },
  language: { en: 'Language spoken', hi: 'बोली जाने वाली भाषा', gu: 'બોલાતી ભાષા' },
  minRating: { en: 'Minimum rating', hi: 'न्यूनतम रेटिंग', gu: 'ન્યૂનતમ રેટિંગ' },
  found: { en: `${cgs.en.toLowerCase()} found, nearest first`, hi: `${cg.hi} मिले, सबसे पास पहले`, gu: `${cg.gu} મળ્યા, સૌથી નજીક પહેલા` },
  away: { en: 'away', hi: 'दूर', gu: 'દૂર' },
  min: { en: 'min', hi: 'मिनट', gu: 'મિનિટ' },
  perHour: { en: 'per hour', hi: 'प्रति घंटा', gu: 'પ્રતિ કલાક' },
  estTotal: { en: 'Estimated total', hi: 'अनुमानित कुल', gu: 'અંદાજિત કુલ' },
  verified: { en: 'Verified', hi: 'सत्यापित', gu: 'ચકાસાયેલ' },
  newCarer: { en: 'New', hi: 'नया', gu: 'નવા' },
  yearsExp: { en: 'yrs experience', hi: 'वर्ष अनुभव', gu: 'વર્ષ અનુભવ' },
  noCarers: { en: `No ${cg.en.toLowerCase()} is available at this time. Try another time.`, hi: `इस समय कोई ${cg.hi} उपलब्ध नहीं है। दूसरा समय चुनें।`, gu: `આ સમયે કોઈ ${cg.gu} ઉપલબ્ધ નથી. બીજો સમય પસંદ કરો.` },
  notServiceable: { en: `No verified ${cgs.en.toLowerCase()} are available in your area yet.`, hi: `आपके क्षेत्र में अभी कोई सत्यापित ${cg.hi} उपलब्ध नहीं है।`, gu: `તમારા વિસ્તારમાં હાલમાં કોઈ ચકાસાયેલ ${cg.gu} ઉપલબ્ધ નથી.` },
  addAddressFirst: { en: 'Add an address first', hi: 'पहले पता जोड़ें', gu: 'પહેલા સરનામું ઉમેરો' },
  logout: { en: 'Logout', hi: 'लॉगआउट', gu: 'લૉગઆઉટ' },
  fontSize: { en: 'Text size', hi: 'अक्षर का आकार', gu: 'અક્ષરનું કદ' },
  callUs: { en: 'Prefer to book by phone? Call us', hi: 'फ़ोन से बुक करना चाहते हैं? हमें कॉल करें', gu: 'ફોનથી બુક કરવું છે? અમને કૉલ કરો' },
  error: { en: 'Something went wrong. Please try again.', hi: 'कुछ गलत हो गया। कृपया फिर कोशिश करें।', gu: 'કંઈક ખોટું થયું. કૃપા કરીને ફરી પ્રયાસ કરો.' },
  loginWithPhone: { en: 'Phone OTP', hi: 'फ़ोन OTP', gu: 'ફોન OTP' },
  loginWithEmail: { en: 'Email', hi: 'ईमेल', gu: 'ઇમેઇલ' },
  email: { en: 'Email address', hi: 'ईमेल पता', gu: 'ઇમેઇલ સરનામું' },
  password: { en: 'Password', hi: 'पासवर्ड', gu: 'પાસવર્ડ' },
  login: { en: 'Login', hi: 'लॉगिन', gu: 'લૉગિન' },
  resendIn: { en: 'Resend OTP in', hi: 'OTP फिर भेजें', gu: 'ફરી OTP મોકલો' },
  resendOtp: { en: 'Resend OTP', hi: 'OTP फिर भेजें', gu: 'ફરી OTP મોકલો' },
  changeNumber: { en: 'Change mobile number', hi: 'मोबाइल नंबर बदलें', gu: 'મોબાઇલ નંબર બદલો' },
  viewProfile: { en: 'View profile', hi: 'प्रोफ़ाइल देखें', gu: 'પ્રોફાઇલ જુઓ' },
  close: { en: 'Close', hi: 'बंद करें', gu: 'બંધ કરો' },
  servicesOffered: { en: 'Services offered', hi: 'उपलब्ध सेवाएं', gu: 'ઉપલબ્ધ સેવાઓ' },
  jobsDone: { en: 'visits completed', hi: 'विज़िट पूरी हुईं', gu: 'વિઝિટ પૂર્ણ થઈ' },
  serviceRadius: { en: 'Service area radius', hi: 'सेवा क्षेत्र दूरी', gu: 'સેવા વિસ્તાર અંતર' },
  bookingNextStep: { en: 'Booking request flow will be connected next.', hi: 'बुकिंग अनुरोध फ़्लो अगले चरण में जोड़ा जाएगा।', gu: 'બુકિંગ વિનંતી પ્રક્રિયા આગળના પગલામાં જોડાશે.' },
  carerHome: { en: `${cp.en} dashboard`, hi: `${cp.hi} डैशबोर्ड`, gu: `${cp.gu} ડેશબોર્ડ` },
  carerOnline: { en: 'You are ONLINE for emergency requests', hi: 'आप आपातकालीन अनुरोधों के लिए ऑनलाइन हैं', gu: 'તમે કટોકટી વિનંતીઓ માટે ઓનલાઇન છો' },
  carerOffline: { en: 'You are OFFLINE', hi: 'आप ऑफ़लाइन हैं', gu: 'તમે ઓફલાઇન છો' },
  goOnline: { en: 'Go online', hi: 'ऑनलाइन हों', gu: 'ઓનલાઇન થાઓ' },
  goOffline: { en: 'Go offline', hi: 'ऑफ़लाइन हों', gu: 'ઓફલાઇન થાઓ' },
  verificationStatus: { en: 'Verification status', hi: 'सत्यापन स्थिति', gu: 'ચકાસણી સ્થિતિ' },
  pendingApproval: { en: 'Your documents are under admin review. You can go online after approval.', hi: 'आपके दस्तावेज़ एडमिन की समीक्षा में हैं। स्वीकृति के बाद आप ऑनलाइन हो सकते हैं।', gu: 'તમારા દસ્તાવેજો એડમિનની તપાસ હેઠળ છે. મંજૂરી પછી તમે ઓનલાઇન થઈ શકશો.' },
  // Live tracking & DPDP location sharing consent (EN / HI / GU)
  trackingConsentTitle: {
    en: 'Share live location while on the way?',
    hi: 'रास्ते में रहते हुए लाइव लोकेशन साझा करें?',
    gu: 'રસ્તામાં હોવ ત્યારે લાઇવ લોકેશન શેર કરવું છે?',
  },
  trackingConsentBody: {
    en: 'Your location is shared with the patient until you arrive. Sharing stops automatically as soon as you check in or if the booking is cancelled.',
    hi: 'आपके पहुँचने तक आपकी लोकेशन मरीज़ के साथ साझा की जाएगी। चेक-इन करते ही या बुकिंग रद्द होने पर लोकेशन साझा करना अपने आप बंद हो जाएगा।',
    gu: 'તમે પહોંચો ત્યાં સુધી તમારું લોકેશન દર્દી સાથે શેર કરવામાં આવશે. ચેક-ઇન કરતાની સાથે જ અથવા બુકિંગ રદ થતાં શેરિંગ આપમેળે બંધ થઈ જશે.',
  },
  trackingConsentAgree: {
    en: 'I agree & start sharing location',
    hi: 'मैं सहमत हूँ और लोकेशन साझा करना शुरू करें',
    gu: 'હું સંમત છું અને લોકેશન શેરિંગ શરૂ કરો',
  },
  trackingSharingOn: {
    en: 'Sharing location',
    hi: 'लोकेशन साझा हो रही है',
    gu: 'લોકેશન શેર થઈ રહ્યું છે',
  },
  trackingStopSharing: {
    en: 'Stop sharing',
    hi: 'साझा करना रोकें',
    gu: 'શેરિંગ બંધ કરો',
  },
  trackingResumeSharing: {
    en: 'Resume sharing',
    hi: 'फिर से साझा करें',
    gu: 'ફરી શેર કરો',
  },
  trackingNavigate: {
    en: 'Navigate',
    hi: 'नेविगेट करें',
    gu: 'નેવિગેટ કરો',
  },
  trackingStateOnTheWay: {
    en: `${cg.en} is on the way`,
    hi: `${cg.hi} रास्ते में हैं`,
    gu: `${cg.gu} રસ્તામાં છે`,
  },
  trackingStateArriving: {
    en: 'Arriving now',
    hi: 'अभी पहुँच रहे हैं',
    gu: 'હમણાં પહોંચી રહ્યા છે',
  },
  trackingStateArrived: {
    en: `${cg.en} has arrived`,
    hi: `${cg.hi} पहुँच गए हैं`,
    gu: `${cg.gu} પહોંચી ગયા છે`,
  },
  trackingStateStale: {
    en: 'Location not updating',
    hi: 'लोकेशन अपडेट नहीं हो रही है',
    gu: 'લોકેશન અપડેટ થઈ રહ્યું નથી',
  },
  trackingPausedWarning: {
    en: 'Location sharing is paused. Please keep this tab open and GPS turned on so the patient can track your arrival.',
    hi: 'लोकेशन साझा करना रुका हुआ है। कृपया इस टैब को खुला रखें और GPS चालू रखें ताकि मरीज़ आपके आने का समय देख सकें।',
    gu: 'લોકેશન શેરિંગ થોભાવ્યું છે. કૃપા કરીને આ ટૅબ ખુલ્લું રાખો અને GPS ચાલુ રાખો જેથી દર્દી તમારું આગમન જોઈ શકે.',
  },
  trackingNextTurns: {
    en: 'Next turns',
    hi: 'अगले मोड़',
    gu: 'આગળના વળાંક',
  },
  // Full-screen Carer Navigation Mode (EN / HI / GU)
  navStartNavigation: {
    en: 'Start navigation',
    hi: 'नेविगेशन शुरू करें',
    gu: 'નેવિગેશન શરૂ કરો',
  },
  navThen: {
    en: 'Then',
    hi: 'फिर',
    gu: 'પછી',
  },
  navRerouting: {
    en: 'Rerouting…',
    hi: 'नया रास्ता खोज रहे हैं…',
    gu: 'નવો રસ્તો શોધી રહ્યા છીએ…',
  },
  navRecenter: {
    en: 'Re-center',
    hi: 'केंद्र में लाएं',
    gu: 'કેન્દ્રમાં લાવો',
  },
  navStopPrompt: {
    en: 'Stop navigation?',
    hi: 'नेविगेशन बंद करें?',
    gu: 'નેવિગેશન બંધ કરવું છે?',
  },
  navStopConfirm: {
    en: 'Stop navigation',
    hi: 'बंद करें',
    gu: 'બંધ કરો',
  },
  navStopKeepGoing: {
    en: 'Keep navigating',
    hi: 'जारी रखें',
    gu: 'ચાલુ રાખો',
  },
  navArrivedTitle: {
    en: 'You have arrived',
    hi: 'आप पहुँच गए हैं',
    gu: 'તમે પહોંચી ગયા છો',
  },
  navCheckInNow: {
    en: 'Check in now',
    hi: 'अभी चेक-इन करें',
    gu: 'હમણાં ચેક-ઇન કરો',
  },
  navVoiceOn: {
    en: 'Voice on',
    hi: 'आवाज़ चालू',
    gu: 'અવાજ ચાલુ',
  },
  navVoiceOff: {
    en: 'Voice off',
    hi: 'आवाज़ बंद',
    gu: 'અવાજ બંધ',
  },
  // Redesigned mobile-first carer tracking card (EN / HI / GU)
  trackingOpenGoogleMaps: {
    en: 'Open in Google Maps',
    hi: 'Google Maps में खोलें',
    gu: 'Google Maps માં ખોલો',
  },
  trackingStopConfirmPrompt: {
    en: 'Stop sharing location? The patient will be told.',
    hi: 'लोकेशन साझा करना बंद करें? मरीज़ को सूचित किया जाएगा।',
    gu: 'લોકેશન શેર કરવાનું બંધ કરવું છે? દર્દીને જાણ કરવામાં આવશે.',
  },
  trackingStopConfirmYes: {
    en: 'Yes, stop sharing',
    hi: 'हाँ, बंद करें',
    gu: 'હા, બંધ કરો',
  },
  trackingStopConfirmCancel: {
    en: 'Cancel',
    hi: 'रद्द करें',
    gu: 'રદ કરો',
  },
  trackingSeeAllTurns: {
    en: 'See all turns',
    hi: 'सभी मोड़ देखें',
    gu: 'બધા વળાંક જુઓ',
  },
  trackingHideTurns: {
    en: 'Hide turns',
    hi: 'मोड़ छिपाएँ',
    gu: 'વળાંક છુપાવો',
  },
  trackingStaleBanner: {
    en: 'Location not updating, last update',
    hi: 'लोकेशन अपडेट नहीं हो रही है, अंतिम अपडेट',
    gu: 'લોકેશન અપડેટ થઈ રહ્યું નથી, છેલ્લું અપડેટ',
  },
  trackingScreenAwakeTooltip: {
    en: 'Screen awake while sharing location',
    hi: 'लोकेशन साझा करते समय स्क्रीन चालू रहेगी',
    gu: 'લોકેશન શેર કરતી વખતે સ્ક્રીન ચાલુ રહેશે',
  },
  trackingDrivingTo: {
    en: 'Driving to',
    hi: 'जा रहे हैं',
    gu: 'જઈ રહ્યા છો',
  },
  // Primary address & Someone-else Map Pin Picker (EN / HI / GU)
  myAddressTitle: {
    en: 'My address',
    hi: 'मेरा पता',
    gu: 'મારું સરનામું',
  },
  myAddressSetBtn: {
    en: 'Set my address',
    hi: 'मेरा पता सेट करें',
    gu: 'મારું સરનામું સેટ કરો',
  },
  myAddressEditBtn: {
    en: 'Edit',
    hi: 'बदलें',
    gu: 'બદલો',
  },
  myAddressRequiredNote: {
    en: 'Please set your primary address before your first booking.',
    hi: 'पहली बुकिंग से पहले कृपया अपना मुख्य पता सेट करें।',
    gu: 'પ્રથમ બુકિંગ પહેલાં કૃપા કરીને તમારું મુખ્ય સરનામું સેટ કરો.',
  },
  visitAtLabel: {
    en: 'Visit at',
    hi: 'विज़िट का पता',
    gu: 'વિઝિટનું સરનામું',
  },
  pickStateLabel: {
    en: 'Select state',
    hi: 'राज्य चुनें',
    gu: 'રાજ્ય પસંદ કરો',
  },
  pickCityLabel: {
    en: 'Select city',
    hi: 'शहर चुनें',
    gu: 'શહેર પસંદ કરો',
  },
  continueToMap: {
    en: 'Continue to map',
    hi: 'मैप पर आगे बढ़ें',
    gu: 'નકશા પર આગળ વધો',
  },
  outOfServiceCity: {
    en: 'We do not serve this city yet',
    hi: 'हम अभी इस शहर में सेवा नहीं देते हैं',
    gu: 'અમે હજુ આ શહેરમાં સેવા આપતા નથી',
  },
  confirmLocationBtn: {
    en: 'Confirm location',
    hi: 'लोकेशन कन्फर्म करें',
    gu: 'લોકેશન કન્ફર્મ કરો',
  },
  saveMyAddressBtn: {
    en: 'Save my address',
    hi: 'मेरा पता सहेजें',
    gu: 'મારું સરનામું સાચવો',
  },
  useCurrentLocationBtn: {
    en: 'Use my current location',
    hi: 'मेरी वर्तमान लोकेशन का उपयोग करें',
    gu: 'મારું હાલનું લોકેશન વાપરો',
  },
  houseFlatLabel: {
    en: 'House / Flat no.',
    hi: 'मकान / फ़्लैट नं.',
    gu: 'મકાન / ફ્લેટ નં.',
  },
  streetAreaLabel: {
    en: 'Street / Area',
    hi: 'गली / क्षेत्र',
    gu: 'શેરી / વિસ્તાર',
  },
  landmarkLabel: {
    en: 'Landmark (optional)',
    hi: 'नज़दीकी पहचान (वैकल्पिक)',
    gu: 'નજીકની ઓળખ (વૈકલ્પિક)',
  },
  pincodeLabel: {
    en: 'Pincode',
    hi: 'पिनकोड',
    gu: 'પિનકોડ',
  },
  contactNameLabel: {
    en: 'Person’s name (at visit)',
    hi: 'व्यक्ति का नाम',
    gu: 'વ્યક્તિનું નામ',
  },
  contactPhoneLabel: {
    en: 'Contact phone',
    hi: 'संपर्क फ़ोन नंबर',
    gu: 'સંપર્ક ફોન નંબર',
  },
  manualAddressHint: {
    en: 'Could not auto-fill address here — please type the street/area below.',
    hi: 'पता अपने आप नहीं मिल सका — कृपया नीचे गली/क्षेत्र लिखें।',
    gu: 'સરનામું આપમેળે મળી શક્યું નહીં — કૃપા કરીને નીચે શેરી/વિસ્તાર લખો.',
  },
  pinDragHint: {
    en: 'Tap anywhere on the map or drag the red pin to set the exact house.',
    hi: 'सही घर चुनने के लिए मैप पर टैप करें या लाल पिन को खिसकाएं।',
    gu: 'ચોક્કસ ઘર પસંદ કરવા નકશા પર ટૅપ કરો અથવા લાલ પિન ખસેડો.',
  },
  // Carer 5-step onboarding & public profile
  carerOnboardingTitle: {
    en: `${cp.en} Profile & KYC Onboarding`,
    hi: `${cp.hi} प्रोफ़ाइल और KYC पंजीकरण`,
    gu: `${cp.gu} પ્રોફાઇલ અને KYC નોંધણી`,
  },
  stepPhotoBasics: {
    en: '1. Photo & Basics',
    hi: '1. फ़ोटो और जानकारी',
    gu: '1. ફોટો અને માહિતી',
  },
  stepExpSkills: {
    en: '2. Skills & Experience',
    hi: '2. कौशल और अनुभव',
    gu: '2. કૌશલ્ય અને અનુભવ',
  },
  stepServicesRates: {
    en: '3. Services & Schedule',
    hi: '3. सेवाएं और समय',
    gu: '3. સેવાઓ અને સમય',
  },
  stepDocuments: {
    en: '4. Documents',
    hi: '4. दस्तावेज़',
    gu: '4. દસ્તાવેજો',
  },
  stepPreviewSubmit: {
    en: '5. Preview & Submit',
    hi: '5. पूर्वावलोकन और सबमिट',
    gu: '5. પૂર્વાવલોકન અને સબમિટ',
  },
  profileCompleteness: {
    en: 'Profile completeness',
    hi: 'प्रोफ़ाइल पूर्णता',
    gu: 'પ્રોફાઇલ પૂર્ણતા',
  },
  saveAndContinue: {
    en: 'Save & Continue',
    hi: 'सहेजें और आगे बढ़ें',
    gu: 'સાચવો અને આગળ વધો',
  },
  cropAndUpload: {
    en: 'Crop & Upload Photo',
    hi: 'क्रॉप करें और अपलोड करें',
    gu: 'ક્રોપ કરો અને અપલોડ કરો',
  },
  dpdpConsentTitle: {
    en: 'Privacy & Document Consent (DPDP)',
    hi: 'गोपनीयता और दस्तावेज़ सहमति (DPDP)',
    gu: 'ગોપનીયતા અને દસ્તાવેજ સંમતિ (DPDP)',
  },
  dpdpConsentBody: {
    en: 'I consent to DailyHomeCare collecting my profile photo, identity proof, and qualification certificates solely for verification and displaying my approved public profile to patients. Rejected applicant files are automatically deleted after 30 days.',
    hi: 'मैं सहमत हूँ कि DailyHomeCare सत्यापन और मरीज़ों को मेरी स्वीकृत प्रोफ़ाइल दिखाने के लिए मेरी फ़ोटो, पहचान पत्र और प्रमाण-पत्र सुरक्षित रूप से रखेगा। अस्वीकृत आवेदक की फ़ाइलें 30 दिनों में हटा दी जाएंगी।',
    gu: 'હું સંમત છું કે DailyHomeCare ચકાસણી અને દર્દીઓને મારી મંજૂર પ્રોફાઇલ બતાવવા માટે મારો ફોટો, ઓળખ પત્ર અને પ્રમાણપત્રો સુરક્ષિત રાખશે. અસ્વીકૃત અરજદારની ફાઇલો 30 દિવસમાં કાઢી નાખવામાં આવશે.',
  },
  dpdpConsentAgree: {
    en: 'I agree & give consent',
    hi: 'मैं सहमत हूँ',
    gu: 'હું સંમત છું',
  },
  publicProfilePreview: {
    en: 'Public Profile Preview (What Patients See)',
    hi: 'पब्लिक प्रोफ़ाइल पूर्वावलोकन (मरीज़ यह देखेंगे)',
    gu: 'પબ્લિક પ્રોફાઇલ પૂર્વાવલોકન (દર્દીઓ આ જોશે)',
  },
  aboutCarer: {
    en: 'About',
    hi: 'परिचय',
    gu: 'પરિચય',
  },
  skillsHeading: {
    en: 'Skills',
    hi: 'कौशल',
    gu: 'કૌશલ્યો',
  },
  pastRolesHeading: {
    en: 'Past Experience',
    hi: 'पिछला अनुभव',
    gu: 'પાછલો અનુભવ',
  },
  qualificationsHeading: {
    en: 'Qualifications',
    hi: 'योग्यताएं',
    gu: 'લાયકાતો',
  },
  verifiedTick: {
    en: 'Verified',
    hi: 'सत्यापित',
    gu: 'ચકાસાયેલ',
  },
  reviewsHeading: {
    en: 'Patient Reviews',
    hi: 'मरीज़ों की समीक्षाएं',
    gu: 'દર્દીઓના રિવ્યુ',
  },
  memberSinceLabel: {
    en: 'Member since',
    hi: 'सदस्य बने',
    gu: 'સભ્ય ત્યારથી',
  },
  jobsCompletedLabel: {
    en: 'visits completed',
    hi: 'विज़िट पूर्ण',
    gu: 'મુલાકાતો પૂર્ણ',
  },
  // Public Caregiver Portfolio (/c/:slug)
  caregiverLabel: {
    en: 'Caregiver',
    hi: 'केयरगिवर',
    gu: 'કેરગીવર',
  },
  profileNotAvailableTitle: {
    en: 'Profile not available',
    hi: 'प्रोफ़ाइल उपलब्ध नहीं है',
    gu: 'પ્રોફાઇલ ઉપલબ્ધ નથી',
  },
  profileNotAvailableDesc: {
    en: 'This caregiver profile is currently unavailable or no longer listed.',
    hi: 'यह केयरगिवर प्रोफ़ाइल अभी उपलब्ध नहीं है।',
    gu: 'આ કેરગીવર પ્રોફાઇલ હાલમાં ઉપલબ્ધ નથી.',
  },
  shareProfile: {
    en: 'Share',
    hi: 'शेयर करें',
    gu: 'શેર કરો',
  },
  copyLink: {
    en: 'Copy link',
    hi: 'लिंक कॉपी करें',
    gu: 'લિંક કૉપિ કરો',
  },
  linkCopied: {
    en: 'Link copied!',
    hi: 'लिंक कॉपी हो गया!',
    gu: 'લિંક કૉપિ થઈ ગઈ!',
  },
  shareWhatsApp: {
    en: 'Share on WhatsApp',
    hi: 'WhatsApp पर शेयर करें',
    gu: 'WhatsApp પર શેર કરો',
  },
  bookCaregiverPrefix: {
    en: 'Book',
    hi: 'बुक करें',
    gu: 'બુક કરો',
  },
  priceFromLabel: {
    en: 'From',
    hi: 'शुरू',
    gu: 'શરૂઆત',
  },
  nextAvailableLabel: {
    en: 'Next available',
    hi: 'अगली उपलब्धता',
    gu: 'આગામી ઉપલબ્ધતા',
  },
  tapServiceToSelect: {
    en: 'Tap a service to book directly',
    hi: 'सीधे बुक करने के लिए सेवा चुनें',
    gu: 'સીધું બુક કરવા સેવા પસંદ કરો',
  },
  readMore: {
    en: 'Read more',
    hi: 'और पढ़ें',
    gu: 'વધુ વાંચો',
  },
  showLess: {
    en: 'Show less',
    hi: 'कम दिखाएं',
    gu: 'ઓછું બતાવો',
  },
  seeAllReviews: {
    en: 'See all reviews',
    hi: 'सभी समीक्षाएं देखें',
    gu: 'બધા રિવ્યુ જુઓ',
  },
  verifiedByDhc: {
    en: 'Verified by DailyHomeCare',
    hi: 'DailyHomeCare द्वारा सत्यापित',
    gu: 'DailyHomeCare દ્વારા ચકાસાયેલ',
  },
  paymentsProtected: {
    en: 'Payments protected in the app',
    hi: 'ऐप में भुगतान सुरक्षित है',
    gu: 'એપમાં ચુકવણી સુરક્ષિત છે',
  },
  showNearbyCaregivers: {
    en: 'Show nearby caregivers',
    hi: 'नज़दीकी केयरगिवर देखें',
    gu: 'નજીકના કેરગીવર જુઓ',
  },
  myPublicPageTitle: {
    en: 'My public caregiver page',
    hi: 'मेरा पब्लिक केयरगिवर पेज',
    gu: 'મારું પબ્લિક કેરગીવર પેજ',
  },
} as const;

export type Key = keyof typeof dict;

interface I18n { lang: Lang; setLang: (l: Lang) => void; t: (k: Key) => string }
const Ctx = createContext<I18n | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  // English-only mode for launch
  const [lang] = useState<Lang>('en');
  const setLang = (_l: Lang) => {};
  useEffect(() => { document.documentElement.lang = 'en'; }, []);
  const t = (k: Key) => dict[k].en;
  return <Ctx.Provider value={{ lang, setLang, t }}>{children}</Ctx.Provider>;
}
export const useI18n = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error('I18nProvider missing');
  return c;
};
