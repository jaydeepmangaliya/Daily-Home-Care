export const EMERGENCY_SURGE_PCT = 50;
export const PLATFORM_COMMISSION_PCT = 20; // Platform keeps 20%; carer always receives 80%.

export interface PriceBreakdown {
  hourlyRatePaise: number;
  durationMin: number;
  servicePaise: number;
  surgePct: number;
  surgePaise: number;
  totalPaise: number;
  commissionPct: number;
  commissionPaise: number;
  carerEarningPaise: number;
}

/** Integer-only money calculation (all amounts in paise). */
export function calculateBookingPrice(p: {
  hourlyRatePaise: number;
  durationMin: number;
  isEmergency?: boolean;
  commissionPct?: number;
}): PriceBreakdown {
  const commissionPct = p.commissionPct ?? PLATFORM_COMMISSION_PCT;
  const surgePct = p.isEmergency ? EMERGENCY_SURGE_PCT : 0;
  const servicePaise = Math.round((p.hourlyRatePaise * p.durationMin) / 60);
  const surgePaise = Math.round((servicePaise * surgePct) / 100);
  const totalPaise = servicePaise + surgePaise;
  const commissionPaise = Math.round((totalPaise * commissionPct) / 100);
  const carerEarningPaise = totalPaise - commissionPaise;
  return {
    hourlyRatePaise: p.hourlyRatePaise,
    durationMin: p.durationMin,
    servicePaise,
    surgePct,
    surgePaise,
    totalPaise,
    commissionPct,
    commissionPaise,
    carerEarningPaise,
  };
}

export interface CancelFeePreview {
  canCancel: boolean;
  feePct: number;
  feePaise: number;
  refundPaise: number;
  policyNote: string;
}

/**
 * Cancellation policy:
 * - Before acceptance (requested): free (0%)
 * - Carer or admin cancels: free for customer (0%)
 * - Accepted & >= 4 hours before start: free (0%)
 * - Accepted & < 4 hours before start: 50% fee
 * - Carer is already on the way: 100% fee
 * - In progress / completed / cancelled / expired: cannot cancel
 */
export function calculateCancellationFee(p: {
  status: string;
  startAt: Date;
  totalPaise: number;
  cancelledBy: 'customer' | 'carer' | 'admin' | 'system';
  paymentStatus: string;
  now?: Date;
}): CancelFeePreview {
  const cancellable = ['requested', 'accepted', 'on_the_way'];
  if (!cancellable.includes(p.status)) {
    return {
      canCancel: false,
      feePct: 0,
      feePaise: 0,
      refundPaise: 0,
      policyNote: `Cannot cancel a booking that is ${p.status.replace('_', ' ')}`,
    };
  }

  let feePct = 0;
  let policyNote = 'Free cancellation before caregiver acceptance';

  if (p.cancelledBy !== 'customer') {
    feePct = 0;
    policyNote = 'No fee to customer when cancelled by caregiver or support';
  } else if (p.status === 'on_the_way') {
    feePct = 100;
    policyNote = '100% cancellation fee applies once the caregiver is on the way';
  } else if (p.status === 'accepted') {
    const now = p.now ?? new Date();
    const hoursLeft = (p.startAt.getTime() - now.getTime()) / 3_600_000;
    if (hoursLeft < 4) {
      feePct = 50;
      policyNote = '50% cancellation fee applies within 4 hours of visit start';
    } else {
      feePct = 0;
      policyNote = 'Free cancellation up to 4 hours before visit start';
    }
  }

  const feePaise = Math.round((p.totalPaise * feePct) / 100);
  const alreadyPaid = p.paymentStatus === 'test_paid';
  const refundPaise = alreadyPaid ? Math.max(p.totalPaise - feePaise, 0) : 0;
  return { canCancel: true, feePct, feePaise, refundPaise, policyNote };
}
