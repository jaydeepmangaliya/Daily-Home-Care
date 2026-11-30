import {
  ArrowRight, BadgeCheck, Ban, Check, CheckCheck, CheckCircle2, Clock, FileCheck2,
  Globe2, Heart, HeartHandshake, KeyRound, Lock, MapPin, MessageCircle, PhoneCall,
  RefreshCw, ShieldCheck, Sparkles, Star, Stethoscope, UserCheck, Users, Wallet, Zap,
} from 'lucide-react';

interface SectionActions {
  onBook: (serviceCode?: string) => void;
  onJoinCarer: () => void;
}

/** 7-Point In-Person Carer Vetting Pipeline */
export function VettingDeepDiveSection({ onBook }: Pick<SectionActions, 'onBook'>) {
  const steps = [
    {
      num: '01',
      title: 'Masked Government ID (DPDP Compliant)',
      desc: 'Caregivers upload a masked Aadhaar (first 8 digits hidden) or PAN card. We never store raw 12-digit Aadhaar numbers.',
    },
    {
      num: '02',
      title: 'Photo-to-ID Identity Match',
      desc: 'Our KYC admin visually matches the caregiver’s live profile photo against their submitted government ID.',
    },
    {
      num: '03',
      title: 'Police Verification Check',
      desc: 'Background clearance checked within the last 12 months before granting full verified standing.',
    },
    {
      num: '04',
      title: 'Qualification & Certificate Review',
      desc: 'Nurses, physiotherapists, and trained attendants submit clinical or home-care training certificates for inspection.',
    },
    {
      num: '05',
      title: 'Two Reference Calls',
      desc: 'Our team speaks directly with 2 personal or previous-family references to verify punctuality and temperament.',
    },
    {
      num: '06',
      title: 'In-Person Verification Interview',
      desc: 'Every caregiver completes an in-person verification interview before their profile can appear in patient search.',
    },
    {
      num: '07',
      title: 'Signed Caregiver Code of Conduct',
      desc: 'Strict agreement covering patient dignity, hygiene standards, punctuality, and household privacy.',
    },
  ];

  return (
    <section className="py-16 sm:py-20">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid items-start gap-10 lg:grid-cols-12">
          {/* Left Sticky Summary */}
          <div className="lg:sticky lg:top-24 lg:col-span-5">
            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold tracking-widest text-brand-600 uppercase">
              <FileCheck2 className="h-3.5 w-3.5" /> 7-Point KYC &amp; Vetting
            </span>
            <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
              How every caregiver earns the Verified badge
            </h2>
            <p className="mt-3 text-base leading-relaxed text-slate-600">
              No caregiver can go online or appear in your search until our Admin KYC team inspects their documents and completes every check on our 7-point verification checklist.
            </p>

            <div className="mt-6 rounded-3xl border border-brand-200 bg-gradient-to-br from-brand-50 via-white to-white p-6 shadow-xs">
              <div className="flex items-center gap-2.5 text-sm font-extrabold text-brand-900">
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand-600 text-white">
                  <ShieldCheck className="h-5 w-5" />
                </span>
                Zero unverified caregivers in search
              </div>
              <p className="mt-2.5 text-sm leading-relaxed text-slate-600">
                If any uploaded document is blurry, expired, or unmasked, our team rejects it with specific feedback and holds the profile until a clean replacement is verified.
              </p>
              <button
                type="button"
                onClick={() => onBook()}
                className="mt-5 inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-brand-600 px-5 text-sm font-bold text-white shadow-xs transition hover:bg-brand-700"
              >
                Browse Verified Caregivers <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Right 7-Step Checklist Cards */}
          <div className="grid gap-3.5 sm:grid-cols-2 lg:col-span-7">
            {steps.map((s) => (
              <div
                key={s.num}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs transition hover:border-brand-300 hover:shadow-md"
              >
                <div className="flex items-center justify-between">
                  <span className="inline-flex h-7 items-center rounded-full bg-brand-50 px-2.5 text-xs font-extrabold text-brand-700">
                    Check {s.num}
                  </span>
                  <BadgeCheck className="h-5 w-5 text-emerald-600" />
                </div>
                <h3 className="mt-3 text-base font-extrabold text-slate-900">{s.title}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600 sm:text-sm">{s.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/** Inside a Live Visit: WebSocket Chat, Privacy Unlock, Auto-Backup & Ratings */
export function LiveVisitExperienceSection() {
  return (
    <section className="border-y border-slate-200/80 bg-white py-16 sm:py-20">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-2xl text-center">
          <span className="inline-flex items-center gap-1.5 text-xs font-extrabold tracking-widest text-brand-600 uppercase">
            <Sparkles className="h-3.5 w-3.5" /> Real-Time Visit Experience
          </span>
          <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
            Stay connected from booking tap to visit completion
          </h2>
          <p className="mt-3 text-base text-slate-600">
            Powered by live WebSockets so every status update, arrival notice, and message appears instantly — with zero page reloads.
          </p>
        </div>

        <div className="mt-12 grid gap-6 lg:grid-cols-3">
          {/* Card 1: Live Visit Chat Preview */}
          <div className="flex flex-col justify-between rounded-3xl border border-slate-200 bg-[#fbfdfc] p-6">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full bg-brand-50 px-3 py-1 text-xs font-bold text-brand-800">
                <MessageCircle className="h-3.5 w-3.5 text-brand-600" /> Built-In Live Chat
              </div>
              <h3 className="mt-4 text-lg font-extrabold text-slate-900">
                Private chat opens the moment your caregiver accepts
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                Share gate instructions, medicine reminders, or arrival updates in real time with typing indicators and read ticks. Automatically turns read-only once the visit ends.
              </p>
            </div>

            {/* Mini Chat UI Mockup */}
            <div className="mt-5 space-y-2 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
              <div className="rounded-xl bg-brand-50 px-3 py-1.5 text-center text-[11px] font-bold text-brand-800">
                Booking accepted · Live chat is now open
              </div>
              <div className="flex justify-start">
                <div className="max-w-[85%] rounded-2xl rounded-bl-sm border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800">
                  Namaste! Starting now, will reach in 10 mins.
                </div>
              </div>
              <div className="flex justify-end">
                <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-brand-600 px-3 py-2 text-xs text-white">
                  <span>Thank you! Please ring bell twice for Papa.</span>
                  <span className="mt-0.5 flex items-center justify-end gap-0.5 text-[10px] text-brand-100">
                    10:02 AM <CheckCheck className="h-3 w-3 text-sky-200" />
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Card 2: Privacy-First Contact & Address Lifecycle */}
          <div className="flex flex-col justify-between rounded-3xl border border-slate-200 bg-[#fbfdfc] p-6">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800">
                <Lock className="h-3.5 w-3.5 text-emerald-600" /> Smart Privacy Lifecycle
              </div>
              <h3 className="mt-4 text-lg font-extrabold text-slate-900">
                Phone &amp; address unlock only during active visits
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                Both family and caregiver phone numbers stay masked before acceptance and automatically re-mask the moment the visit finishes.
              </p>
            </div>

            <div className="mt-5 space-y-2.5">
              {[
                ['Before accept', 'Area name only · Phone masked (+91 ••••••0001)', 'bg-slate-100 text-slate-700'],
                ['Active visit', 'Direct Call button, exact address & 4-digit OTP unlocked', 'bg-emerald-50 text-emerald-800 border-emerald-200'],
                ['After visit', 'Phone numbers automatically hidden again · Chat archived', 'bg-brand-50 text-brand-800 border-brand-200'],
              ].map(([stage, desc, cls]) => (
                <div key={stage} className={`rounded-2xl border border-slate-200 p-3 text-xs ${cls}`}>
                  <div className="font-extrabold uppercase tracking-wide text-[10px]">{stage}</div>
                  <div className="mt-0.5 font-semibold">{desc}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Card 3: Verified Ratings & Quality Loop */}
          <div className="flex flex-col justify-between rounded-3xl border border-slate-200 bg-[#fbfdfc] p-6">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full bg-amber-50 px-3 py-1 text-xs font-bold text-amber-800">
                <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500" /> Verified Visit Ratings
              </div>
              <h3 className="mt-4 text-lg font-extrabold text-slate-900">
                Rate every completed visit in two taps
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                Only customers who actually completed a visit can leave a star rating and compliment tags — keeping every caregiver’s rating 100% genuine.
              </p>
            </div>

            <div className="mt-5 rounded-2xl border border-amber-200/80 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold text-slate-900">Visit Completed</span>
                <div className="flex gap-0.5 text-amber-400">
                  {[1, 2, 3, 4, 5].map((n) => <Star key={n} className="h-4 w-4 fill-current" />)}
                </div>
              </div>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {['Punctual', 'Kind & patient', 'Followed care notes', 'Great with elders'].map((tag) => (
                  <span key={tag} className="rounded-full bg-brand-50 px-2.5 py-0.5 text-[11px] font-bold text-brand-800">
                    {tag}
                  </span>
                ))}
              </div>
              <p className="mt-2.5 text-xs italic text-slate-600">
                “Very gentle with my father and gave medicines right on schedule.”
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Real-Life Household Care Scenarios */
export function CareScenariosSection({ onBook }: Pick<SectionActions, 'onBook'>) {
  const scenarios = [
    {
      Icon: Heart,
      badge: 'Daily Senior Support',
      title: 'Parents living independently at home',
      desc: 'Morning or evening companion visits for walks, warm tea, BP/sugar reminders, doctor appointment prep, and friendly Gujarati or Hindi conversation.',
      serviceCode: 'elderly_companion',
      cta: 'Book Elderly Companion',
    },
    {
      Icon: Stethoscope,
      badge: 'Post-Discharge Recovery',
      title: 'Recovering after knee, hip, or cardiac surgery',
      desc: 'Trained post-surgery caregivers and physiotherapists help with safe transfers, home exercises, wound care support, and daily comfort.',
      serviceCode: 'post_surgery_care',
      cta: 'Book Post-Surgery Care',
    },
    {
      Icon: Users,
      badge: 'New Parents & Infants',
      title: 'Newborn & postnatal mother support',
      desc: 'Experienced baby-care helpers assist with gentle infant baths, soothing, feeding schedules, and night shifts so new mothers can rest.',
      serviceCode: 'baby_care',
      cta: 'Book Baby Care',
    },
    {
      Icon: Zap,
      badge: 'Urgent Same-Day Help',
      title: 'When you need verified help in 30 minutes',
      desc: 'Toggle Emergency Mode to match only live online caregivers within your travel radius with a rapid 2-minute acceptance countdown.',
      serviceCode: 'elderly_companion',
      cta: 'Check Online Caregivers Now',
    },
  ];

  return (
    <section className="py-16 sm:py-20">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-2xl text-center">
          <span className="text-xs font-extrabold tracking-widest text-brand-600 uppercase">Built for Real Families</span>
          <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
            Care tailored to every stage of family life
          </h2>
          <p className="mt-3 text-base text-slate-600">
            Book a single 2-hour visit, an overnight shift, or recurring daily support — for yourself or for a loved one in another city.
          </p>
        </div>

        <div className="mt-10 grid gap-6 md:grid-cols-2">
          {scenarios.map(({ Icon, badge, title, desc, serviceCode, cta }) => (
            <div key={title} className="flex flex-col justify-between rounded-3xl border border-slate-200 bg-white p-7 shadow-2xs transition hover:border-brand-300 hover:shadow-lg">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-3 py-1 text-xs font-bold text-brand-800">
                    {badge}
                  </span>
                  <span className="grid h-10 w-10 place-items-center rounded-xl bg-slate-100 text-brand-700">
                    <Icon className="h-5 w-5" />
                  </span>
                </div>
                <h3 className="mt-4 text-xl font-extrabold text-slate-900">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">{desc}</p>
              </div>
              <button
                type="button"
                onClick={() => onBook(serviceCode)}
                className="mt-6 inline-flex items-center gap-1.5 text-sm font-extrabold text-brand-700 hover:text-brand-800"
              >
                {cta} <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/** Transparent Pricing, 80/20 Split & Fair Cancellation Policy */
export function PricingTransparencySection() {
  return (
    <section id="pricing" className="border-y border-slate-200/80 bg-white py-16 sm:py-20">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-2xl text-center">
          <span className="inline-flex items-center gap-1.5 text-xs font-extrabold tracking-widest text-brand-600 uppercase">
            <Wallet className="h-3.5 w-3.5" /> Zero Hidden Charges
          </span>
          <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
            Honest hourly pricing &amp; fair cancellation rules
          </h2>
          <p className="mt-3 text-base text-slate-600">
            See the exact rupee total before you confirm. Pay online or choose Cash on Service — with 80% going directly to your caregiver.
          </p>
        </div>

        <div className="mt-10 grid gap-6 lg:grid-cols-12">
          {/* Example Transparent Breakdown */}
          <div className="rounded-3xl border border-brand-200 bg-gradient-to-br from-brand-50/60 via-white to-white p-7 lg:col-span-5">
            <div className="text-xs font-extrabold tracking-wide text-brand-700 uppercase">Example Visit Breakdown</div>
            <h3 className="mt-1 text-xl font-extrabold text-slate-900">2-Hour Elderly Companion Visit</h3>
            <p className="mt-1 text-xs text-slate-500">Based on a verified caregiver rate of ₹300/hr</p>

            <div className="mt-5 space-y-2.5 rounded-2xl border border-slate-200 bg-white p-4 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-600">Hourly rate × 2 hours</span>
                <b className="tnum text-slate-900">₹600</b>
              </div>
              <div className="flex justify-between border-t border-slate-100 pt-2.5 text-xs">
                <span className="font-semibold text-emerald-700">Direct to caregiver (80%)</span>
                <b className="tnum text-emerald-700">₹480</b>
              </div>
              <div className="flex justify-between text-xs">
                <span className="font-semibold text-slate-500">Platform safety, KYC &amp; ops (20%)</span>
                <b className="tnum text-slate-600">₹120</b>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap gap-2 text-xs font-bold text-slate-700">
              <span className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 border border-slate-200">
                <Check className="h-3.5 w-3.5 text-brand-600" /> Online or Cash on Service
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 border border-slate-200">
                <Check className="h-3.5 w-3.5 text-brand-600" /> Admin-capped min/max rates
              </span>
            </div>
          </div>

          {/* Clear Cancellation & Auto-Backup Policy */}
          <div className="grid gap-4 sm:grid-cols-2 lg:col-span-7">
            <div className="rounded-3xl border border-slate-200 bg-[#fbfdfc] p-6">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                <CheckCircle2 className="h-5 w-5" />
              </div>
              <h3 className="mt-3 text-base font-extrabold text-slate-900">Free Cancellation (&gt; 4 hrs)</h3>
              <p className="mt-1.5 text-sm text-slate-600">
                Cancel anytime before a caregiver accepts, or more than 4 hours before your scheduled visit start, with <b>₹0 fee</b>.
              </p>
            </div>

            <div className="rounded-3xl border border-slate-200 bg-[#fbfdfc] p-6">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
                <Clock className="h-5 w-5" />
              </div>
              <h3 className="mt-3 text-base font-extrabold text-slate-900">Late Notice (&lt; 4 hrs)</h3>
              <p className="mt-1.5 text-sm text-slate-600">
                50% applies within 4 hours of start (and 100% once the caregiver is already on the way) so caregivers are fairly compensated for blocked time.
              </p>
            </div>

            <div className="rounded-3xl border border-slate-200 bg-[#fbfdfc] p-6">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-700">
                <RefreshCw className="h-5 w-5" />
              </div>
              <h3 className="mt-3 text-base font-extrabold text-slate-900">If a Caregiver Cancels: ₹0 Fee</h3>
              <p className="mt-1.5 text-sm text-slate-600">
                You pay nothing — our system immediately auto-offers your visit to the next nearest verified caregiver and alerts our ops desk.
              </p>
            </div>

            <div className="rounded-3xl border border-slate-200 bg-[#fbfdfc] p-6">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
                <Ban className="h-5 w-5" />
              </div>
              <h3 className="mt-3 text-base font-extrabold text-slate-900">Easy Rescheduling</h3>
              <p className="mt-1.5 text-sm text-slate-600">
                Need a different time or duration? Reschedule straight from your booking page and we’ll re-match the nearest available caregiver.
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Senior-Friendly Multilingual & Accessibility Showcase */
export function AccessibilityLanguageSection() {
  return (
    <section className="py-16 sm:py-20">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid items-center gap-8 rounded-3xl border border-slate-200 bg-white p-7 shadow-xs sm:p-10 lg:grid-cols-12">
          <div className="lg:col-span-6">
            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold tracking-widest text-brand-600 uppercase">
              <Globe2 className="h-3.5 w-3.5" /> Designed for Every Generation
            </span>
            <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900">
              Comfortable for seniors, effortless for families
            </h2>
            <p className="mt-3 text-base leading-relaxed text-slate-600">
              Parents shouldn’t struggle with tiny buttons or English-only screens. DailyHomeCare includes built-in accessibility controls right in the top bar.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-3 lg:col-span-6">
            <div className="rounded-2xl border border-slate-200 bg-[#fbfdfc] p-4">
              <Globe2 className="h-6 w-6 text-brand-600" />
              <div className="mt-3 text-sm font-extrabold text-slate-900">3 Languages</div>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Switch anytime between <b>English</b>, <b>हिन्दी</b>, and <b>ગુજરાતી</b>.
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-[#fbfdfc] p-4">
              <KeyRound className="h-6 w-6 text-brand-600" />
              <div className="mt-3 text-sm font-extrabold text-slate-900">Simple OTP Check-In</div>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Clear 4-digit doorstep arrival code so seniors and families always feel safe.
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-[#fbfdfc] p-4">
              <MapPin className="h-6 w-6 text-brand-600" />
              <div className="mt-3 text-sm font-extrabold text-slate-900">Any City Booking</div>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Save your parents’ home address and book verified caregivers from anywhere.
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/** High-Impact Closing Dual CTA Banner */
export function FinalCtaSection({ onBook, onJoinCarer }: SectionActions) {
  return (
    <section className="pb-16 sm:pb-20">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-brand-900 via-brand-800 to-brand-700 px-6 py-12 text-center text-white shadow-xl sm:px-12 sm:py-16">
          <div className="mx-auto max-w-2xl">
            <div className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3.5 py-1 text-xs font-bold text-brand-100">
              <HeartHandshake className="h-4 w-4" /> Trusted Local Home Care
            </div>
            <h2 className="mt-4 text-3xl font-extrabold tracking-tight sm:text-4xl">
              Ready to book verified home care near your family?
            </h2>
            <p className="mt-3 text-base text-brand-100">
              Create your free account in 30 seconds with mobile OTP — see nearest verified caregivers, upfront hourly rates, and live arrival times immediately.
            </p>

            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => onBook()}
                className="inline-flex min-h-13 items-center justify-center gap-2 rounded-2xl bg-white px-7 py-3.5 text-base font-extrabold text-brand-800 shadow-lg transition hover:-translate-y-0.5 hover:bg-brand-50"
              >
                Find Nearest Verified Caregiver <ArrowRight className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={onJoinCarer}
                className="inline-flex min-h-13 items-center justify-center gap-2 rounded-2xl border-2 border-white/30 bg-white/10 px-6 py-3.5 text-base font-bold text-white backdrop-blur-xs transition hover:-translate-y-0.5 hover:bg-white/20"
              >
                <UserCheck className="h-5 w-5" /> Join as a Caregiver (Keep 80%)
              </button>
            </div>

            <div className="mt-7 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs font-semibold text-brand-100/90">
              <span className="inline-flex items-center gap-1.5"><KeyRound className="h-3.5 w-3.5" /> 4-digit OTP check-in</span>
              <span className="inline-flex items-center gap-1.5"><MessageCircle className="h-3.5 w-3.5" /> Live WebSocket chat</span>
              <span className="inline-flex items-center gap-1.5"><PhoneCall className="h-3.5 w-3.5" /> Direct call once accepted</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
