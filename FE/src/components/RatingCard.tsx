import { useState } from 'react';
import { AlertCircle, CheckCircle2, Sparkles, Star } from 'lucide-react';
import { api } from '../api';
import { formatDateTime } from '../utils';

export interface BookingReview {
  id: string;
  rating: number;
  tags: string[];
  comment: string | null;
  createdAt: string;
}

const RATING_LABELS: Record<number, string> = {
  1: 'Needs improvement',
  2: 'Fair',
  3: 'Good',
  4: 'Very good',
  5: 'Excellent!',
};

const POSITIVE_TAGS = [
  'Punctual',
  'Kind & patient',
  'Followed care notes',
  'Very clean',
  'Great with elders',
  'Clear communication',
];

const IMPROVE_TAGS = [
  'Arrived late',
  'Communication',
  'Care instructions',
  'Hygiene',
  'Rushed visit',
];

interface RatingCardProps {
  bookingId: string;
  carerName: string;
  review: BookingReview | null;
  isCustomer: boolean;
  isCarer: boolean;
  onSubmitted: (updatedBooking: any) => void;
}

export function RatingCard({
  bookingId,
  carerName,
  review,
  isCustomer,
  isCarer,
  onSubmitted,
}: RatingCardProps) {
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [tags, setTags] = useState<string[]>([]);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Already rated: show clean review summary to patient, carer, and admin.
  if (review) {
    return (
      <div id="rate" className="rounded-3xl border border-amber-200 bg-gradient-to-br from-amber-50/70 via-white to-white p-6 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-amber-100 text-amber-600">
              <Star className="h-5 w-5 fill-amber-400 text-amber-500" />
            </span>
            <div>
              <h2 className="text-sm font-extrabold text-slate-900">
                {isCustomer
                  ? `Thank you for rating ${carerName}`
                  : isCarer
                    ? 'Patient rating for this visit'
                    : 'Customer review'}
              </h2>
              <p className="text-xs font-semibold text-slate-500">Submitted {formatDateTime(review.createdAt)}</p>
            </div>
          </div>

          <div className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-3 py-1">
            {[1, 2, 3, 4, 5].map((n) => (
              <Star
                key={n}
                className={`h-4 w-4 ${n <= review.rating ? 'fill-amber-400 text-amber-400' : 'text-slate-300'}`}
              />
            ))}
            <span className="tnum ml-1 text-xs font-extrabold text-amber-900">{review.rating}/5</span>
          </div>
        </div>

        {review.tags.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {review.tags.map((t) => (
              <span key={t} className="rounded-full border border-brand-200 bg-brand-50 px-2.5 py-0.5 text-xs font-bold text-brand-800">
                {t}
              </span>
            ))}
          </div>
        )}

        {review.comment && (
          <p className="mt-3 rounded-2xl border border-slate-100 bg-slate-50 px-4 py-3 text-sm font-medium text-slate-700">
            “{review.comment}”
          </p>
        )}
      </div>
    );
  }

  // Only the customer who booked can submit a rating.
  if (!isCustomer) return null;

  const activeStars = hover || rating;
  const tagOptions = activeStars > 0 && activeStars <= 3 ? IMPROVE_TAGS : POSITIVE_TAGS;

  function toggleTag(t: string) {
    setTags((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t].slice(0, 6)));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (rating < 1 || rating > 5) {
      setError('Tap a star (1 to 5) to rate your visit.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const { data } = await api(`/bookings/${bookingId}/review`, {
        method: 'POST',
        body: {
          rating,
          tags: tags.length > 0 ? tags : undefined,
          comment: comment.trim() || undefined,
        },
      });
      onSubmitted(data);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      id="rate"
      onSubmit={submit}
      className="rounded-3xl border-2 border-amber-300 bg-gradient-to-br from-amber-50/80 via-white to-white p-6 shadow-sm"
    >
      <div className="flex items-start gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-amber-100 text-amber-600">
          <Sparkles className="h-5 w-5" />
        </span>
        <div>
          <span className="text-[11px] font-extrabold tracking-wider text-amber-700 uppercase">Visit Completed</span>
          <h2 className="mt-0.5 text-lg font-extrabold text-slate-900">
            How was your visit with {carerName}?
          </h2>
          <p className="text-xs font-medium text-slate-600">
            Your rating updates {carerName}’s verified score and helps families nearby.
          </p>
        </div>
      </div>

      {/* Interactive 5-Star Selector */}
      <div className="mt-5 flex flex-col items-center rounded-2xl border border-amber-100 bg-white px-4 py-4">
        <div className="flex items-center gap-2" role="radiogroup" aria-label="Rate caregiver from 1 to 5 stars">
          {[1, 2, 3, 4, 5].map((n) => {
            const filled = n <= activeStars;
            return (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={rating === n}
                aria-label={`${n} star${n > 1 ? 's' : ''}`}
                onMouseEnter={() => setHover(n)}
                onMouseLeave={() => setHover(0)}
                onClick={() => {
                  setRating(n);
                  setError('');
                  // Clear mismatched tags if switching between low and high rating
                  setTags((prev) => prev.filter((t) => (n <= 3 ? IMPROVE_TAGS : POSITIVE_TAGS).includes(t)));
                }}
                className="rounded-xl p-1.5 transition hover:scale-110 focus:outline-none focus:ring-2 focus:ring-amber-400"
              >
                <Star
                  className={`h-9 w-9 transition ${
                    filled ? 'fill-amber-400 text-amber-400 drop-shadow-xs' : 'text-slate-300 hover:text-amber-300'
                  }`}
                />
              </button>
            );
          })}
        </div>
        <div className="mt-2 h-5 text-xs font-extrabold text-amber-800">
          {activeStars > 0 ? `${activeStars} / 5 · ${RATING_LABELS[activeStars]}` : 'Tap a star to rate'}
        </div>
      </div>

      {/* Quick Compliment / Feedback Chips */}
      {rating > 0 && (
        <div className="mt-4 space-y-3">
          <div>
            <div className="text-[11px] font-bold tracking-wide text-slate-500 uppercase">
              {rating <= 3 ? 'What could be improved? (optional)' : 'What went well? (optional)'}
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {tagOptions.map((tag) => {
                const picked = tags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleTag(tag)}
                    className={`rounded-full border px-3 py-1 text-xs font-bold transition ${
                      picked
                        ? 'border-brand-600 bg-brand-600 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-brand-400'
                    }`}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label htmlFor="review-comment" className="block text-[11px] font-bold tracking-wide text-slate-500 uppercase">
              Write a short note (optional)
            </label>
            <textarea
              id="review-comment"
              rows={2}
              maxLength={600}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder={`Share your experience with ${carerName}…`}
              className="mt-1.5 w-full rounded-2xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-medium focus:border-brand-600 focus:outline-none"
            />
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="mt-3 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700">
          <AlertCircle className="h-4 w-4 shrink-0" /> {error}
        </div>
      )}

      <button
        type="submit"
        disabled={busy || rating === 0}
        className="mt-4 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-brand-600 px-5 text-sm font-extrabold text-white shadow-sm transition hover:bg-brand-700 disabled:opacity-45"
      >
        <CheckCircle2 className="h-4 w-4" /> {busy ? 'Submitting rating…' : 'Submit rating'}
      </button>
    </form>
  );
}
