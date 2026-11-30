import { randomInt, randomUUID } from 'crypto';
import type mysql from 'mysql2/promise';
import { exec, one, pool, query } from '../../db/pool';
import { ApiError } from '../../common/errors';
import { AuthUser } from '../../common/auth';
import { haversineKm, isValidLatLng, isWithinIndia } from '../../common/geo';
import { maskIndianPhone, normalizeIndianPhone } from '../../common/phone';
import { findNearestCandidates, NearestCandidate, shortName, TRAVEL_BUFFER_MIN } from '../search/service';
import { calculateBookingPrice, calculateCancellationFee } from './pricing';
import { emitToUsers } from '../../realtime/hub';
import { postSystemMessage } from '../chat/service';
import { stopTrackingForBooking } from '../tracking/service';
import { checkServiceable } from '../location/routes';

export interface VisitAddressInput {
  houseFlat?: string;
  line1: string;
  area?: string;
  landmark?: string;
  city?: string;
  state?: string;
  pincode?: string;
  lat: number;
  lng: number;
}

export const MAX_OFFER_TRIES = 5;
export const OFFER_TTL_NORMAL_MIN = 5;
export const OFFER_TTL_EMERGENCY_MIN = 2;

export type BookingStatus = 'requested' | 'accepted' | 'on_the_way' | 'in_progress' | 'completed' | 'cancelled' | 'expired';

async function logStatus(
  conn: Pick<mysql.PoolConnection, 'query'>,
  bookingId: number,
  fromStatus: string | null,
  toStatus: string,
  actorUserId: number | null,
  actorRole: string | null,
  note?: string | null,
) {
  await conn.query(
    `INSERT INTO booking_status_history (booking_id, from_status, to_status, actor_user_id, actor_role, note)
     VALUES (:bid, :from, :to, :actor, :role, :note)`,
    { bid: bookingId, from: fromStatus, to: toStatus, actor: actorUserId, role: actorRole, note: note ?? null },
  );
}

function validateWindow(startAt: Date | undefined, durationMin: number, isEmergency: boolean) {
  const now = new Date();
  const start = startAt ?? new Date(now.getTime() + 30 * 60000);
  if (!isEmergency && start.getTime() < now.getTime() - 2 * 60000) {
    throw new ApiError(400, 'TIME_IN_PAST', 'Start time must be in the future');
  }
  if (start.getTime() > now.getTime() + 90 * 24 * 3600 * 1000) {
    throw new ApiError(400, 'TIME_TOO_FAR', 'You can book up to 90 days ahead');
  }
  const end = new Date(start.getTime() + durationMin * 60000);
  return { startAt: start, endAt: end };
}

interface ResolvedVisitLocation {
  addressDbId: number | null;
  addressUuid: string | null;
  label: string;
  houseFlat: string | null;
  line1: string;
  landmark: string | null;
  area: string;
  city: string | null;
  state: string | null;
  pincode: string | null;
  lat: number;
  lng: number;
  isSnapshot: boolean;
}

async function resolveAndValidateBookingLocation(
  userId: number,
  addressId?: string,
  visitAddress?: VisitAddressInput,
): Promise<ResolvedVisitLocation> {
  let loc: ResolvedVisitLocation;

  if (visitAddress) {
    const cleanPin = visitAddress.pincode && /^\d{6}$/.test(visitAddress.pincode) ? visitAddress.pincode : null;
    loc = {
      addressDbId: null,
      addressUuid: null,
      label: visitAddress.city ? `Visit in ${visitAddress.city}` : 'Visit location',
      houseFlat: visitAddress.houseFlat?.trim() || null,
      line1: visitAddress.line1.trim(),
      landmark: visitAddress.landmark?.trim() || null,
      area: visitAddress.area?.trim() || visitAddress.city?.trim() || visitAddress.line1.trim().slice(0, 60),
      city: visitAddress.city?.trim() || null,
      state: visitAddress.state?.trim() || null,
      pincode: cleanPin,
      lat: Number(visitAddress.lat),
      lng: Number(visitAddress.lng),
      isSnapshot: true,
    };
  } else {
    let addr: any = null;
    if (addressId) {
      addr = await one<any>(
        'SELECT * FROM addresses WHERE uuid = :id AND user_id = :u AND deleted_at IS NULL',
        { id: addressId, u: userId },
      );
      if (!addr) throw new ApiError(404, 'ADDRESS_NOT_FOUND', 'Address not found');
    } else {
      // Self booking default: automatically use the patient's single primary address
      addr = await one<any>(
        'SELECT * FROM addresses WHERE user_id = :u AND deleted_at IS NULL AND is_primary = 1 ORDER BY id DESC LIMIT 1',
        { u: userId },
      );
      if (!addr) {
        addr = await one<any>(
          'SELECT * FROM addresses WHERE user_id = :u AND deleted_at IS NULL ORDER BY id DESC LIMIT 1',
          { u: userId },
        );
      }
      if (!addr) {
        throw new ApiError(400, 'PRIMARY_ADDRESS_REQUIRED', 'Please set your primary address before booking');
      }
    }
    loc = {
      addressDbId: Number(addr.id),
      addressUuid: addr.uuid,
      label: addr.label || 'My address',
      houseFlat: addr.house_flat ?? null,
      line1: addr.line1,
      landmark: addr.landmark ?? null,
      area: addr.area || addr.city_name || 'Local area',
      city: addr.city_name ?? null,
      state: addr.state_name ?? null,
      pincode: addr.pincode ?? null,
      lat: Number(addr.lat),
      lng: Number(addr.lng),
      isSnapshot: false,
    };
  }

  if (!isWithinIndia(loc.lat, loc.lng)) {
    throw new ApiError(400, 'LOCATION_OUTSIDE_INDIA', 'Booking location must be inside India');
  }
  const svc = await checkServiceable(loc.lat, loc.lng);
  if (!svc.serviceable) {
    throw new ApiError(422, 'OUT_OF_SERVICE_AREA', 'We do not serve this city yet');
  }

  return loc;
}

async function diagnoseDirectCarerUnavailable(carerUuid: string, lat: number, lng: number): Promise<ApiError> {
  const cp = await one<any>(
    `SELECT cp.home_lat, cp.home_lng, cp.service_radius_km, cp.verification_status
     FROM carer_profiles cp JOIN users u ON u.id = cp.user_id
     WHERE u.uuid = :u AND u.status = 'active'`,
    { u: carerUuid },
  );
  if (cp && cp.verification_status === 'approved' && cp.home_lat != null && cp.home_lng != null) {
    const distKm = Math.round(haversineKm(lat, lng, Number(cp.home_lat), Number(cp.home_lng)) * 10) / 10;
    const maxRadius = Number(cp.service_radius_km ?? 10);
    if (distKm > maxRadius) {
      return new ApiError(
        422,
        'CARER_OUT_OF_RADIUS',
        `This caregiver does not cover your area (${distKm} km away, max ${maxRadius} km).`,
      );
    }
  }
  return new ApiError(409, 'CARER_UNAVAILABLE', 'Selected caregiver is not available for this date and time');
}

/** Price quote before creating a booking. */
export async function quoteBooking(p: {
  userId: number;
  serviceId: number;
  addressId?: string;
  visitAddress?: VisitAddressInput;
  carerId?: string;
  startAt?: Date;
  durationMin: number;
  isEmergency: boolean;
}) {
  const service = await one<any>('SELECT id, code, name_en, name_hi, name_gu FROM services WHERE id = :id AND is_active = 1', { id: p.serviceId });
  if (!service) throw new ApiError(404, 'SERVICE_NOT_FOUND', 'Service not found');

  const loc = await resolveAndValidateBookingLocation(p.userId, p.addressId, p.visitAddress);

  const { startAt, endAt } = validateWindow(p.startAt, p.durationMin, p.isEmergency);
  const candidates = await findNearestCandidates({
    lat: loc.lat, lng: loc.lng, serviceId: p.serviceId, startAt, endAt, isEmergency: p.isEmergency,
  });

  let picked: NearestCandidate | undefined;
  if (p.carerId) {
    picked = candidates.find((c) => c.uuid === p.carerId);
    if (!picked) throw await diagnoseDirectCarerUnavailable(p.carerId, loc.lat, loc.lng);
  } else {
    picked = candidates[0];
    if (!picked) throw new ApiError(404, 'NO_CARER_AVAILABLE', 'No caregivers are available near this address for this time');
  }

  const price = calculateBookingPrice({ hourlyRatePaise: picked.hourlyRatePaise, durationMin: p.durationMin, isEmergency: p.isEmergency });
  return {
    service: { id: service.id, code: service.code, name: { en: service.name_en, hi: service.name_hi, gu: service.name_gu } },
    address: {
      id: loc.addressUuid,
      label: loc.label,
      houseFlat: loc.houseFlat,
      line1: loc.line1,
      landmark: loc.landmark,
      area: loc.area,
      city: loc.city,
      state: loc.state,
      pincode: loc.pincode,
    },
    carer: p.carerId ? { carerId: picked.uuid, name: shortName(picked.fullName), distanceKm: Math.round(picked.distanceKm * 10) / 10 } : null,
    eligibleCarersCount: candidates.length,
    startAt: startAt.toISOString(),
    endAt: endAt.toISOString(),
    isEmergency: p.isEmergency,
    offerTimeoutMinutes: p.isEmergency ? OFFER_TTL_EMERGENCY_MIN : OFFER_TTL_NORMAL_MIN,
    price,
    cancellationPolicy: 'Free up to 4 hours before start; 50% within 4 hours; 100% once caregiver is on the way.',
  };
}

/** Create a booking (direct or nearest) and dispatch the first offer with timer. */
export async function createBooking(p: {
  customerUserId: number;
  serviceId: number;
  addressId?: string;
  visitAddress?: VisitAddressInput;
  mode: 'direct' | 'nearest';
  carerId?: string;
  startAt?: Date;
  durationMin: number;
  isEmergency: boolean;
  paymentMode: 'test_online' | 'cash';
  notes?: string;
  bookedFor?: 'self' | 'other';
  recipientId?: string;
  recipientName?: string;
  recipientRelation?: string;
  recipientPhone?: string;
}) {
  const service = await one<any>('SELECT id FROM services WHERE id = :id AND is_active = 1', { id: p.serviceId });
  if (!service) throw new ApiError(404, 'SERVICE_NOT_FOUND', 'Service not found');

  const loc = await resolveAndValidateBookingLocation(p.customerUserId, p.addressId, p.visitAddress);

  if (p.mode === 'direct' && !p.carerId) throw new ApiError(400, 'CARER_REQUIRED', 'carerId is required in direct mode');

  const bookedFor: 'self' | 'other' = p.bookedFor === 'other' || p.visitAddress || p.recipientId || p.recipientName ? 'other' : 'self';
  let recipientDbId: number | null = null;
  let recipientName: string | null = null;
  let recipientRelation: string | null = null;
  let recipientPhone: string | null = null;

  if (bookedFor === 'other') {
    if (p.recipientId) {
      const rec = await one<any>(
        'SELECT id, full_name, relation, phone FROM care_recipients WHERE uuid = :u AND owner_user_id = :owner AND deleted_at IS NULL',
        { u: p.recipientId, owner: p.customerUserId },
      );
      if (!rec) throw new ApiError(404, 'RECIPIENT_NOT_FOUND', 'Saved family member not found');
      recipientDbId = Number(rec.id);
      recipientName = p.recipientName ?? rec.full_name;
      recipientRelation = p.recipientRelation ?? rec.relation;
      recipientPhone = p.recipientPhone ? normalizeIndianPhone(p.recipientPhone) : (rec.phone ?? null);
    } else {
      if (!p.recipientName || p.recipientName.trim().length < 2) {
        throw new ApiError(400, 'RECIPIENT_REQUIRED', 'Please enter the name of the person receiving care');
      }
      recipientName = p.recipientName.trim();
      recipientRelation = (p.recipientRelation || 'Family').trim();
      recipientPhone = p.recipientPhone && p.recipientPhone.trim() ? normalizeIndianPhone(p.recipientPhone) : null;
    }
  }

  const { startAt, endAt } = validateWindow(p.startAt, p.durationMin, p.isEmergency);
  const candidates = await findNearestCandidates({
    lat: loc.lat, lng: loc.lng, serviceId: p.serviceId, startAt, endAt, isEmergency: p.isEmergency,
  });

  const first = p.mode === 'direct' ? candidates.find((c) => c.uuid === p.carerId) : candidates[0];
  if (!first) {
    if (p.mode === 'direct' && p.carerId) {
      throw await diagnoseDirectCarerUnavailable(p.carerId, loc.lat, loc.lng);
    }
    throw new ApiError(
      404,
      'NO_CARER_AVAILABLE',
      'No caregivers are available near this address for this time',
    );
  }

  const price = calculateBookingPrice({ hourlyRatePaise: first.hourlyRatePaise, durationMin: p.durationMin, isEmergency: p.isEmergency });
  const ttlMin = p.isEmergency ? OFFER_TTL_EMERGENCY_MIN : OFFER_TTL_NORMAL_MIN;
  const bookingUuid = randomUUID();
  const offerUuid = randomUUID();

  const conn = await pool.getConnection();
  let bookingId = 0;
  try {
    await conn.beginTransaction();
    const [bRes] = (await conn.query(
      `INSERT INTO bookings
       (uuid, customer_user_id, recipient_id, booked_for, recipient_name, recipient_relation, recipient_phone,
        address_id, visit_house_flat, visit_line1, visit_area, visit_landmark, visit_city, visit_state,
        visit_pincode, visit_lat, visit_lng, visit_contact_name, visit_contact_phone,
        carer_id, service_id, start_at, end_at, duration_min,
        status, booking_mode, offer_round, is_emergency, surge_pct, hourly_rate_paise, service_paise,
        surge_paise, total_paise, commission_pct, commission_paise, carer_earning_paise,
        payment_mode, payment_status, notes)
       VALUES (:uuid, :cust, :recId, :bookedFor, :recName, :recRel, :recPhone,
        :addr, :vHouse, :vLine1, :vArea, :vLandmark, :vCity, :vState,
        :vPin, :vLat, :vLng, :vContactName, :vContactPhone,
        NULL, :svc, :start, :end, :dur,
        'requested', :mode, 1, :emerg, :surgePct, :rate, :svcPaise,
        :surgePaise, :total, :commPct, :commPaise, :earning,
        :payMode, :payStatus, :notes)`,
      {
        uuid: bookingUuid, cust: p.customerUserId, recId: recipientDbId, bookedFor,
        recName: recipientName, recRel: recipientRelation, recPhone: recipientPhone,
        addr: loc.addressDbId,
        vHouse: loc.isSnapshot ? loc.houseFlat : null,
        vLine1: loc.isSnapshot ? loc.line1 : null,
        vArea: loc.isSnapshot ? loc.area : null,
        vLandmark: loc.isSnapshot ? loc.landmark : null,
        vCity: loc.isSnapshot ? loc.city : null,
        vState: loc.isSnapshot ? loc.state : null,
        vPin: loc.isSnapshot ? loc.pincode : null,
        vLat: loc.isSnapshot ? loc.lat : null,
        vLng: loc.isSnapshot ? loc.lng : null,
        vContactName: loc.isSnapshot ? recipientName : null,
        vContactPhone: loc.isSnapshot ? recipientPhone : null,
        svc: p.serviceId,
        start: startAt, end: endAt, dur: p.durationMin, mode: p.mode, emerg: p.isEmergency ? 1 : 0,
        surgePct: price.surgePct, rate: price.hourlyRatePaise, svcPaise: price.servicePaise,
        surgePaise: price.surgePaise, total: price.totalPaise, commPct: price.commissionPct,
        commPaise: price.commissionPaise, earning: price.carerEarningPaise,
        payMode: p.paymentMode, payStatus: p.paymentMode === 'cash' ? 'cash_due' : 'pending',
        notes: p.notes ?? null,
      },
    )) as any;
    bookingId = bRes.insertId;

    await logStatus(
      conn, bookingId, null, 'requested', p.customerUserId, 'PATIENT',
      bookedFor === 'other' ? `Created (${p.mode} mode · for ${recipientRelation})` : `Created (${p.mode} mode)`,
    );

    await conn.query(
      `INSERT INTO booking_offers
       (uuid, booking_id, attempt_round, carer_id, rank_no, distance_km, hourly_rate_paise, carer_earning_paise, status, expires_at)
       VALUES (:ouuid, :bid, 1, :cid, 1, :dist, :rate, :earn, 'pending', UTC_TIMESTAMP() + INTERVAL :ttl MINUTE)`,
      {
        ouuid: offerUuid, bid: bookingId, cid: first.carerId,
        dist: Math.round(first.distanceKm * 100) / 100,
        rate: price.hourlyRatePaise, earn: price.carerEarningPaise, ttl: ttlMin,
      },
    );

    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }

  emitToUsers([p.customerUserId], { type: 'booking.updated', bookingId: bookingUuid, status: 'requested' });
  emitToUsers([first.carerId], { type: 'offer.updated', bookingId: bookingUuid, offerId: offerUuid, status: 'pending' }, false);

  return getBookingDetailById(bookingId, { id: p.customerUserId, uuid: '', roles: ['PATIENT'] });
}

/**
 * Offer the booking to the next nearest untried eligible carer (max 5 tries in the current round),
 * or mark the booking `expired` if no eligible carer remains.
 */
export async function advanceBookingOffers(bookingId: number, triggerNote?: string, preferredCarerId?: number) {
  const meta = await one<any>(
    `SELECT b.*, COALESCE(b.visit_lat, a.lat) AS lat, COALESCE(b.visit_lng, a.lng) AS lng
     FROM bookings b LEFT JOIN addresses a ON a.id = b.address_id
     WHERE b.id = :id`,
    { id: bookingId },
  );
  if (!meta || meta.status !== 'requested' || meta.carer_id !== null) return { status: meta?.status ?? 'missing', offered: false };

  // Compute fresh eligible carers outside the row lock.
  const candidates = await findNearestCandidates({
    lat: meta.lat, lng: meta.lng, serviceId: meta.service_id,
    startAt: new Date(meta.start_at), endAt: new Date(meta.end_at),
    isEmergency: !!meta.is_emergency,
  });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [bRows] = (await conn.query('SELECT * FROM bookings WHERE id = :id FOR UPDATE', { id: bookingId })) as any;
    const b = bRows[0];
    if (!b || b.status !== 'requested' || b.carer_id !== null) {
      await conn.rollback();
      return { status: b?.status ?? 'missing', offered: false };
    }

    // Do not create a duplicate pending offer if one is already active for this round.
    const [active] = (await conn.query(
      "SELECT id FROM booking_offers WHERE booking_id = :bid AND attempt_round = :round AND status = 'pending' FOR UPDATE",
      { bid: bookingId, round: b.offer_round },
    )) as any;
    if (active.length > 0) {
      await conn.rollback();
      return { status: 'requested', offered: false };
    }

    const [triedRows] = (await conn.query(
      'SELECT carer_id FROM booking_offers WHERE booking_id = :bid AND attempt_round = :round',
      { bid: bookingId, round: b.offer_round },
    )) as any;
    const tried = new Set<number>(triedRows.map((r: any) => Number(r.carer_id)));

    let next: NearestCandidate | undefined;
    // In direct mode, do NOT silently offer to other caregivers after the chosen caregiver declines or times out;
    // expire the booking and let the patient explicitly choose "Show nearby caregivers / Retry".
    const directExhausted = b.booking_mode === 'direct' && tried.size >= 1 && !preferredCarerId;
    if (!directExhausted && tried.size < MAX_OFFER_TRIES) {
      if (preferredCarerId && !tried.has(preferredCarerId)) {
        next = candidates.find((c) => c.carerId === preferredCarerId);
      }
      if (!next) {
        next = candidates.find((c) => !tried.has(c.carerId));
      }
    }

    if (!next) {
      await conn.query("UPDATE bookings SET status = 'expired' WHERE id = :id", { id: bookingId });
      await logStatus(
        conn, bookingId, 'requested', 'expired', null, 'SYSTEM',
        directExhausted
          ? 'Selected caregiver declined or did not respond. Choose nearby caregivers if you want to match someone else.'
          : tried.size >= MAX_OFFER_TRIES
            ? `Expired after ${MAX_OFFER_TRIES} caregiver offers`
            : (triggerNote || 'No more eligible caregivers available'),
      );
      await conn.commit();
      emitToUsers([meta.customer_user_id], { type: 'booking.updated', bookingId: meta.uuid, status: 'expired' });
      return { status: 'expired', offered: false };
    }

    const price = calculateBookingPrice({
      hourlyRatePaise: next.hourlyRatePaise,
      durationMin: b.duration_min,
      isEmergency: !!b.is_emergency,
    });
    const ttlMin = b.is_emergency ? OFFER_TTL_EMERGENCY_MIN : OFFER_TTL_NORMAL_MIN;
    const rankNo = tried.size + 1;
    const nextOfferUuid = randomUUID();

    await conn.query(
      `INSERT INTO booking_offers
       (uuid, booking_id, attempt_round, carer_id, rank_no, distance_km, hourly_rate_paise, carer_earning_paise, status, expires_at)
       VALUES (:ouuid, :bid, :round, :cid, :rank, :dist, :rate, :earn, 'pending', UTC_TIMESTAMP() + INTERVAL :ttl MINUTE)`,
      {
        ouuid: nextOfferUuid, bid: bookingId, round: b.offer_round, cid: next.carerId,
        rank: rankNo, dist: Math.round(next.distanceKm * 100) / 100,
        rate: price.hourlyRatePaise, earn: price.carerEarningPaise, ttl: ttlMin,
      },
    );

    // Keep the booking's quoted total aligned with the currently offered carer's rate.
    await conn.query(
      `UPDATE bookings
       SET hourly_rate_paise = :rate, service_paise = :svc, surge_paise = :surge,
           total_paise = :total, commission_paise = :comm, carer_earning_paise = :earn
       WHERE id = :bid`,
      {
        rate: price.hourlyRatePaise, svc: price.servicePaise, surge: price.surgePaise,
        total: price.totalPaise, comm: price.commissionPaise, earn: price.carerEarningPaise, bid: bookingId,
      },
    );

    await conn.commit();
    emitToUsers([meta.customer_user_id], { type: 'booking.updated', bookingId: meta.uuid, status: 'requested' });
    emitToUsers([next.carerId], { type: 'offer.updated', bookingId: meta.uuid, offerId: nextOfferUuid, status: 'pending' }, false);
    return { status: 'requested', offered: true, carerId: next.uuid, rankNo };
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

/** Pending offers for the logged-in carer. Shows AREA ONLY (never full address or customer phone). */
export async function listPendingOffersForCarer(carerUserId: number) {
  const rows = await query<any>(
    `SELECT o.uuid AS offer_uuid, o.rank_no, o.distance_km, o.hourly_rate_paise, o.carer_earning_paise,
            o.offered_at, o.expires_at,
            GREATEST(0, TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), o.expires_at)) AS remaining_seconds,
            b.uuid AS booking_uuid, b.start_at, b.end_at, b.duration_min, b.is_emergency,
            b.payment_mode, b.notes, b.booked_for, b.recipient_relation,
            s.id AS service_id, s.code AS service_code, s.name_en, s.name_hi, s.name_gu,
            COALESCE(b.visit_area, a.area) AS area, COALESCE(b.visit_city, a.city_name, c.name) AS city_name
     FROM booking_offers o
     JOIN bookings b ON b.id = o.booking_id
     JOIN services s ON s.id = b.service_id
     LEFT JOIN addresses a ON a.id = b.address_id
     LEFT JOIN cities c ON c.id = a.city_id
     WHERE o.carer_id = :cid AND o.status = 'pending' AND o.expires_at > UTC_TIMESTAMP() AND b.status = 'requested'
     ORDER BY o.expires_at ASC`,
    { cid: carerUserId },
  );

  return rows.map((r) => ({
    offerId: r.offer_uuid,
    bookingId: r.booking_uuid,
    rankNo: r.rank_no,
    distanceKm: Number(r.distance_km),
    hourlyRatePaise: Number(r.hourly_rate_paise),
    carerEarningPaise: Number(r.carer_earning_paise),
    offeredAt: r.offered_at,
    expiresAt: r.expires_at,
    remainingSeconds: Number(r.remaining_seconds),
    startAt: r.start_at,
    endAt: r.end_at,
    durationMin: r.duration_min,
    isEmergency: !!r.is_emergency,
    paymentMode: r.payment_mode,
    notes: r.notes,
    bookedFor: (r.booked_for ?? 'self') as 'self' | 'other',
    // Privacy rule: before accept, show relationship only (never recipient name/phone or street address).
    recipientRelation: r.booked_for === 'other' ? r.recipient_relation : null,
    service: { id: r.service_id, code: r.service_code, name: { en: r.name_en, hi: r.name_hi, gu: r.name_gu } },
    area: r.area || r.city_name || 'Local area',
  }));
}

/** Recent non-pending offers for the logged-in carer (expired / rejected / accepted / cancelled) — privacy-safe area only. */
export async function listRecentOffersForCarer(carerUserId: number, limit = 15) {
  const rows = await query<any>(
    `SELECT o.uuid AS offer_uuid, o.rank_no, o.distance_km, o.carer_earning_paise, o.status AS offer_status,
            o.offered_at, o.expires_at, o.responded_at,
            b.uuid AS booking_uuid, b.status AS booking_status, b.start_at, b.duration_min, b.is_emergency,
            b.booked_for, b.recipient_relation,
            s.id AS service_id, s.code AS service_code, s.name_en, s.name_hi, s.name_gu,
            COALESCE(b.visit_area, a.area) AS area, COALESCE(b.visit_city, a.city_name, c.name) AS city_name
     FROM booking_offers o
     JOIN bookings b ON b.id = o.booking_id
     JOIN services s ON s.id = b.service_id
     LEFT JOIN addresses a ON a.id = b.address_id
     LEFT JOIN cities c ON c.id = a.city_id
     WHERE o.carer_id = :cid AND (o.status <> 'pending' OR o.expires_at <= UTC_TIMESTAMP())
     ORDER BY o.offered_at DESC
     LIMIT :limit`,
    { cid: carerUserId, limit: Math.min(limit, 50) },
  );

  return rows.map((r) => ({
    offerId: r.offer_uuid,
    bookingId: r.booking_uuid,
    bookingStatus: r.booking_status,
    offerStatus: r.offer_status === 'pending' ? 'expired' : r.offer_status,
    rankNo: r.rank_no,
    distanceKm: Number(r.distance_km),
    carerEarningPaise: Number(r.carer_earning_paise),
    offeredAt: r.offered_at,
    expiresAt: r.expires_at,
    respondedAt: r.responded_at,
    startAt: r.start_at,
    durationMin: r.duration_min,
    isEmergency: !!r.is_emergency,
    bookedFor: (r.booked_for ?? 'self') as 'self' | 'other',
    recipientRelation: r.booked_for === 'other' ? r.recipient_relation : null,
    service: { id: r.service_id, code: r.service_code, name: { en: r.name_en, hi: r.name_hi, gu: r.name_gu } },
    area: r.area || r.city_name || 'Local area',
  }));
}

/**
 * Accept an offer safely using SELECT ... FOR UPDATE.
 * Global lock order: carer_profiles -> bookings -> booking_offers (deadlock-free).
 * Returns 409 SLOT_TAKEN on double-booking (including 30-min travel buffer) or already taken;
 * 409 OFFER_EXPIRED if offer expired or is no longer pending.
 */
export async function acceptOffer(offerUuid: string, carerUserId: number) {
  const pre = await one<{ id: number; booking_id: number; carer_id: number }>(
    'SELECT id, booking_id, carer_id FROM booking_offers WHERE uuid = :u',
    { u: offerUuid },
  );
  if (!pre || pre.carer_id !== carerUserId) throw new ApiError(404, 'OFFER_NOT_FOUND', 'Offer not found');

  const conn = await pool.getConnection();
  let triggerNextAfterTx = false;
  let acceptedCustomerId = 0;
  let acceptedBookingUuid = '';
  try {
    await conn.beginTransaction();

    // 1. Serialize all accepts for this carer (prevents two simultaneous overlapping accepts even when carer has 0 bookings).
    const [cpRows] = (await conn.query(
      'SELECT user_id, verification_status FROM carer_profiles WHERE user_id = :cid FOR UPDATE',
      { cid: carerUserId },
    )) as any;
    const cp = cpRows[0];
    if (!cp || cp.verification_status !== 'approved') throw new ApiError(403, 'NOT_VERIFIED', 'Your caregiver profile is not verified');

    // 2. Lock the booking row.
    const [bRows] = (await conn.query('SELECT * FROM bookings WHERE id = :bid FOR UPDATE', { bid: pre.booking_id })) as any;
    const b = bRows[0];
    if (!b) throw new ApiError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
    acceptedCustomerId = Number(b.customer_user_id);
    acceptedBookingUuid = String(b.uuid);

    // 3. Lock the offer row and check expiry using database UTC clock.
    const [oRows] = (await conn.query(
      `SELECT *, (expires_at <= UTC_TIMESTAMP()) AS is_expired
       FROM booking_offers WHERE id = :oid AND carer_id = :cid FOR UPDATE`,
      { oid: pre.id, cid: carerUserId },
    )) as any;
    const offer = oRows[0];

    if (!offer || offer.status !== 'pending') {
      throw new ApiError(409, 'OFFER_EXPIRED', 'This offer is no longer active');
    }
    if (offer.is_expired) {
      await conn.query("UPDATE booking_offers SET status = 'expired' WHERE id = :oid", { oid: offer.id });
      await conn.commit();
      triggerNextAfterTx = true;
      throw new ApiError(409, 'OFFER_EXPIRED', 'This offer has expired');
    }

    if (b.status !== 'requested' || b.carer_id !== null) {
      throw new ApiError(409, 'SLOT_TAKEN', 'This booking has already been taken');
    }

    // 4. Double-booking check with 30-minute travel buffer (SELECT ... FOR UPDATE).
    const bufMs = TRAVEL_BUFFER_MIN * 60000;
    const startBuf = new Date(new Date(b.start_at).getTime() - bufMs);
    const endBuf = new Date(new Date(b.end_at).getTime() + bufMs);

    const [clashes] = (await conn.query(
      `SELECT id FROM bookings
       WHERE carer_id = :cid AND status IN ('accepted','on_the_way','in_progress')
         AND start_at < :endBuf AND end_at > :startBuf
       FOR UPDATE`,
      { cid: carerUserId, startBuf, endBuf },
    )) as any;
    if (clashes.length > 0) {
      throw new ApiError(409, 'SLOT_TAKEN', 'You already have another booking during this time slot (including 30-minute travel buffer)');
    }

    const [timeOff] = (await conn.query(
      'SELECT id FROM carer_time_off WHERE carer_id = :cid AND start_at < :endAt AND end_at > :startAt FOR UPDATE',
      { cid: carerUserId, startAt: b.start_at, endAt: b.end_at },
    )) as any;
    if (timeOff.length > 0) {
      throw new ApiError(409, 'SLOT_TAKEN', 'This slot overlaps your scheduled time off');
    }

    const price = calculateBookingPrice({
      hourlyRatePaise: Number(offer.hourly_rate_paise),
      durationMin: b.duration_min,
      isEmergency: !!b.is_emergency,
    });
    const checkinOtp = String(randomInt(1000, 10000));
    const payStatus = b.payment_mode === 'cash' ? 'cash_due' : 'test_paid';

    await conn.query(
      `UPDATE bookings
       SET carer_id = :cid, status = 'accepted',
           hourly_rate_paise = :rate, service_paise = :svc, surge_paise = :surge,
           total_paise = :total, commission_paise = :comm, carer_earning_paise = :earn,
           payment_status = :payStatus, checkin_otp = :otp, accepted_at = UTC_TIMESTAMP()
       WHERE id = :bid`,
      {
        cid: carerUserId, rate: price.hourlyRatePaise, svc: price.servicePaise, surge: price.surgePaise,
        total: price.totalPaise, comm: price.commissionPaise, earn: price.carerEarningPaise,
        payStatus, otp: checkinOtp, bid: b.id,
      },
    );
    await conn.query("UPDATE booking_offers SET status = 'accepted', responded_at = UTC_TIMESTAMP() WHERE id = :oid", { oid: offer.id });
    await conn.query(
      "UPDATE booking_offers SET status = 'cancelled' WHERE booking_id = :bid AND id <> :oid AND status = 'pending'",
      { bid: b.id, oid: offer.id },
    );
    await logStatus(conn, b.id, 'requested', 'accepted', carerUserId, 'CARER', 'Accepted by caregiver');

    await conn.commit();
  } catch (e) {
    if (!triggerNextAfterTx) {
      try { await conn.rollback(); } catch {}
    }
    throw e;
  } finally {
    conn.release();
    if (triggerNextAfterTx) {
      await advanceBookingOffers(pre.booking_id, 'Previous offer expired');
    }
  }

  emitToUsers([acceptedCustomerId, carerUserId], {
    type: 'booking.updated', bookingId: acceptedBookingUuid, status: 'accepted', note: 'Caregiver accepted your booking!',
  });
  emitToUsers([carerUserId], { type: 'offer.updated', bookingId: acceptedBookingUuid, offerId: offerUuid, status: 'accepted' }, false);
  // Open the live conversation the moment the carer accepts.
  await postSystemMessage(pre.booking_id, acceptedBookingUuid, 'Booking accepted ✅ Live chat is now open — say hello and share any visit details here.').catch(() => {});

  return getBookingDetailById(pre.booking_id, { id: carerUserId, uuid: '', roles: ['CARER'] });
}

/** Reject an offer and immediately offer to the next nearest carer. */
export async function rejectOffer(offerUuid: string, carerUserId: number, reason?: string) {
  const pre = await one<{ id: number; booking_id: number; carer_id: number }>(
    'SELECT id, booking_id, carer_id FROM booking_offers WHERE uuid = :u',
    { u: offerUuid },
  );
  if (!pre || pre.carer_id !== carerUserId) throw new ApiError(404, 'OFFER_NOT_FOUND', 'Offer not found');

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [oRows] = (await conn.query('SELECT * FROM booking_offers WHERE id = :oid AND carer_id = :cid FOR UPDATE', { oid: pre.id, cid: carerUserId })) as any;
    const offer = oRows[0];
    if (!offer || offer.status !== 'pending') throw new ApiError(409, 'OFFER_EXPIRED', 'This offer is no longer pending');

    await conn.query(
      "UPDATE booking_offers SET status = 'rejected', reject_reason = :reason, responded_at = UTC_TIMESTAMP() WHERE id = :oid",
      { reason: reason ?? null, oid: offer.id },
    );
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }

  emitToUsers([carerUserId], { type: 'offer.updated', offerId: offerUuid, status: 'rejected' }, false);
  const next = await advanceBookingOffers(pre.booking_id, 'Previous caregiver declined');
  return { ok: true, bookingStatus: next.status };
}

/** Carer marks on_the_way (accepted -> on_the_way), optionally recording starting GPS position. */
export async function markOnTheWay(bookingUuid: string, carerUserId: number, startLoc?: { lat?: number; lng?: number }) {
  const b = await one<any>('SELECT * FROM bookings WHERE uuid = :u AND carer_id = :cid', { u: bookingUuid, cid: carerUserId });
  if (!b) throw new ApiError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
  if (b.status !== 'accepted') throw new ApiError(409, 'INVALID_STATUS', `Cannot mark on the way from status ${b.status}`);

  const hasStartGps =
    typeof startLoc?.lat === 'number' &&
    typeof startLoc?.lng === 'number' &&
    isValidLatLng(startLoc.lat, startLoc.lng);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [res] = (await conn.query(
      "UPDATE bookings SET status = 'on_the_way', on_the_way_at = UTC_TIMESTAMP() WHERE id = :id AND status = 'accepted'",
      { id: b.id },
    )) as any;
    if (res.affectedRows === 0) throw new ApiError(409, 'INVALID_STATUS', 'Booking status changed');
    if (hasStartGps) {
      await conn.query(
        'UPDATE carer_profiles SET live_lat = :lat, live_lng = :lng, last_location_at = UTC_TIMESTAMP() WHERE user_id = :cid',
        { lat: startLoc!.lat, lng: startLoc!.lng, cid: carerUserId },
      );
    }
    await logStatus(conn, b.id, 'accepted', 'on_the_way', carerUserId, 'CARER', 'Caregiver started travel');
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
  emitToUsers([b.customer_user_id, carerUserId], {
    type: 'booking.updated', bookingId: b.uuid, status: 'on_the_way', note: 'Caregiver is on the way!',
  });
  return getBookingDetailById(b.id, { id: carerUserId, uuid: '', roles: ['CARER'] });
}

/** Carer checks in (accepted|on_the_way -> in_progress) using patient 4-digit OTP or GPS within 200 m. */
export async function checkInBooking(bookingUuid: string, carerUserId: number, proof: { otp?: string; lat?: number; lng?: number }) {
  const b = await one<any>(
    `SELECT b.*, COALESCE(b.visit_lat, a.lat) AS addr_lat, COALESCE(b.visit_lng, a.lng) AS addr_lng
     FROM bookings b LEFT JOIN addresses a ON a.id = b.address_id
     WHERE b.uuid = :u AND b.carer_id = :cid`,
    { u: bookingUuid, cid: carerUserId },
  );
  if (!b) throw new ApiError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
  if (!['accepted', 'on_the_way'].includes(b.status)) {
    throw new ApiError(409, 'INVALID_STATUS', `Cannot check in from status ${b.status}`);
  }

  let method: 'otp' | 'gps' | null = null;
  if (proof.otp && b.checkin_otp && proof.otp === b.checkin_otp) {
    method = 'otp';
  } else if (proof.lat !== undefined && proof.lng !== undefined) {
    const km = haversineKm(proof.lat, proof.lng, b.addr_lat, b.addr_lng);
    if (km <= 0.2) method = 'gps';
  }
  if (!method) {
    throw new ApiError(400, 'CHECKIN_PROOF_INVALID', 'Enter the 4-digit visit OTP from the patient (or be within 200 m of the address)');
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [res] = (await conn.query(
      "UPDATE bookings SET status = 'in_progress', checked_in_at = UTC_TIMESTAMP() WHERE id = :id AND status IN ('accepted','on_the_way')",
      { id: b.id },
    )) as any;
    if (res.affectedRows === 0) throw new ApiError(409, 'INVALID_STATUS', 'Booking status changed');
    await logStatus(conn, b.id, b.status, 'in_progress', carerUserId, 'CARER', `Checked in via ${method}`);
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
  await stopTrackingForBooking(b.uuid, carerUserId, 'checked_in');
  emitToUsers([b.customer_user_id, carerUserId], {
    type: 'booking.updated', bookingId: b.uuid, status: 'in_progress', note: 'Caregiver checked in — visit started!',
  });
  return getBookingDetailById(b.id, { id: carerUserId, uuid: '', roles: ['CARER'] });
}

/** Carer completes visit (in_progress -> completed). */
export async function completeBooking(bookingUuid: string, carerUserId: number, note?: string) {
  const b = await one<any>('SELECT * FROM bookings WHERE uuid = :u AND carer_id = :cid', { u: bookingUuid, cid: carerUserId });
  if (!b) throw new ApiError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
  if (b.status !== 'in_progress') throw new ApiError(409, 'INVALID_STATUS', `Cannot complete booking from status ${b.status}`);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [res] = (await conn.query(
      `UPDATE bookings
       SET status = 'completed', completed_at = UTC_TIMESTAMP(),
           payment_status = IF(payment_mode = 'cash', 'cash_collected', payment_status)
       WHERE id = :id AND status = 'in_progress'`,
      { id: b.id },
    )) as any;
    if (res.affectedRows === 0) throw new ApiError(409, 'INVALID_STATUS', 'Booking status changed');
    await conn.query('UPDATE carer_profiles SET jobs_completed = jobs_completed + 1 WHERE user_id = :cid', { cid: carerUserId });
    await logStatus(conn, b.id, 'in_progress', 'completed', carerUserId, 'CARER', note || 'Visit completed');
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
  emitToUsers([b.customer_user_id, carerUserId], {
    type: 'booking.updated', bookingId: b.uuid, status: 'completed', note: 'Visit completed! Please rate your caregiver.',
  });
  return getBookingDetailById(b.id, { id: carerUserId, uuid: '', roles: ['CARER'] });
}

/** Customer rates the assigned carer after a visit is completed. */
export async function submitBookingReview(
  bookingUuid: string,
  customerUserId: number,
  input: { rating: number; tags?: string[]; comment?: string },
) {
  const b = await one<any>(
    'SELECT id, uuid, status, customer_user_id, carer_id FROM bookings WHERE uuid = :u AND customer_user_id = :cust',
    { u: bookingUuid, cust: customerUserId },
  );
  if (!b) throw new ApiError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
  if (b.status !== 'completed' || !b.carer_id) {
    throw new ApiError(409, 'VISIT_NOT_COMPLETED', 'You can rate your caregiver once the visit is completed');
  }

  const cleanTags = Array.from(new Set((input.tags ?? []).map((t) => t.trim()).filter(Boolean))).slice(0, 6);
  const cleanComment = input.comment?.trim() ? input.comment.trim() : null;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [existing] = (await conn.query(
      'SELECT id FROM booking_reviews WHERE booking_id = :bid FOR UPDATE',
      { bid: b.id },
    )) as any;
    if (existing.length > 0) {
      throw new ApiError(409, 'ALREADY_RATED', 'You have already rated this visit');
    }

    const [cpRows] = (await conn.query(
      'SELECT rating_avg, rating_count FROM carer_profiles WHERE user_id = :cid FOR UPDATE',
      { cid: b.carer_id },
    )) as any;
    const prevAvg = Number(cpRows[0]?.rating_avg ?? 0);
    const prevCount = Number(cpRows[0]?.rating_count ?? 0);
    const nextCount = prevCount + 1;
    const nextAvg = Math.round(((prevAvg * prevCount + input.rating) / nextCount) * 100) / 100;

    await conn.query(
      `INSERT INTO booking_reviews (uuid, booking_id, carer_id, customer_user_id, rating, tags, comment)
       VALUES (:uuid, :bid, :cid, :cust, :rating, :tags, :comment)`,
      {
        uuid: randomUUID(),
        bid: b.id,
        cid: b.carer_id,
        cust: customerUserId,
        rating: input.rating,
        tags: cleanTags.length > 0 ? JSON.stringify(cleanTags) : null,
        comment: cleanComment,
      },
    );

    await conn.query(
      'UPDATE carer_profiles SET rating_avg = :avg, rating_count = :cnt WHERE user_id = :cid',
      { avg: nextAvg, cnt: nextCount, cid: b.carer_id },
    );

    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }

  emitToUsers([customerUserId, Number(b.carer_id)], {
    type: 'booking.updated',
    bookingId: b.uuid,
    status: 'completed',
    note: `Customer rated the visit ★${input.rating}/5`,
  });

  return getBookingDetailById(b.id, { id: customerUserId, uuid: '', roles: ['PATIENT'] });
}

/** Fee preview before cancelling. */
export async function getCancelPreview(bookingUuid: string, user: AuthUser) {
  const b = await one<any>('SELECT * FROM bookings WHERE uuid = :u', { u: bookingUuid });
  if (!b) throw new ApiError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
  const isCustomer = b.customer_user_id === user.id;
  const isCarer = b.carer_id === user.id;
  const isAdmin = user.roles.includes('ADMIN');
  if (!isCustomer && !isCarer && !isAdmin) throw new ApiError(403, 'FORBIDDEN', 'Not allowed');

  const cancelledBy = isAdmin ? 'admin' : isCustomer ? 'customer' : 'carer';
  return calculateCancellationFee({
    status: b.status,
    startAt: new Date(b.start_at),
    totalPaise: Number(b.total_paise),
    cancelledBy,
    paymentStatus: b.payment_status,
  });
}

/** Cancel booking (customer or admin -> cancelled; carer -> re-offers to next nearest carer with 0 fee to customer). */
export async function cancelBooking(bookingUuid: string, user: AuthUser, reason?: string) {
  const b = await one<any>('SELECT * FROM bookings WHERE uuid = :u', { u: bookingUuid });
  if (!b) throw new ApiError(404, 'BOOKING_NOT_FOUND', 'Booking not found');

  const isCustomer = b.customer_user_id === user.id;
  const isCarer = b.carer_id === user.id;
  const isAdmin = user.roles.includes('ADMIN');
  if (!isCustomer && !isCarer && !isAdmin) throw new ApiError(403, 'FORBIDDEN', 'Not allowed');

  const cancelledBy: 'customer' | 'carer' | 'admin' = isCustomer ? 'customer' : isCarer ? 'carer' : 'admin';
  const fee = calculateCancellationFee({
    status: b.status,
    startAt: new Date(b.start_at),
    totalPaise: Number(b.total_paise),
    cancelledBy,
    paymentStatus: b.payment_status,
  });
  if (!fee.canCancel) throw new ApiError(409, 'INVALID_STATUS', fee.policyNote);

  const conn = await pool.getConnection();
  let shouldReoffer = false;
  let cancelledOfferCarers: number[] = [];
  try {
    await conn.beginTransaction();
    const [rows] = (await conn.query('SELECT * FROM bookings WHERE id = :id FOR UPDATE', { id: b.id })) as any;
    const locked = rows[0];
    if (!['requested', 'accepted', 'on_the_way'].includes(locked.status)) {
      throw new ApiError(409, 'INVALID_STATUS', `Cannot cancel booking in status ${locked.status}`);
    }

    if (cancelledBy === 'carer') {
      // Carer cancelled: 0 fee to patient, release slot and auto-offer to next nearest carer.
      await conn.query(
        `UPDATE bookings
         SET carer_id = NULL, status = 'requested', checkin_otp = NULL,
             accepted_at = NULL, on_the_way_at = NULL,
             payment_status = IF(payment_mode = 'cash', 'cash_due', 'pending')
         WHERE id = :id`,
        { id: b.id },
      );
      await logStatus(conn, b.id, locked.status, 'requested', user.id, 'CARER', `Caregiver cancelled (${reason || 'no reason'}); re-offering`);
      shouldReoffer = true;
    } else {
      const [pendingOffers] = (await conn.query("SELECT carer_id FROM booking_offers WHERE booking_id = :id AND status = 'pending'", { id: b.id })) as any;
      cancelledOfferCarers = pendingOffers.map((o: any) => Number(o.carer_id));
      const nextPayStatus = locked.payment_status === 'test_paid' && fee.refundPaise > 0 ? 'refunded' : locked.payment_status;
      await conn.query(
        `UPDATE bookings
         SET status = 'cancelled', cancelled_by = :by, cancel_reason = :reason,
             cancel_fee_paise = :fee, payment_status = :pay, cancelled_at = UTC_TIMESTAMP()
         WHERE id = :id`,
        { by: cancelledBy, reason: reason ?? null, fee: fee.feePaise, pay: nextPayStatus, id: b.id },
      );
      await conn.query("UPDATE booking_offers SET status = 'cancelled' WHERE booking_id = :id AND status = 'pending'", { id: b.id });
      await logStatus(conn, b.id, locked.status, 'cancelled', user.id, cancelledBy.toUpperCase(), reason || fee.policyNote);
    }
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }

  if (b.status === 'on_the_way') {
    await stopTrackingForBooking(b.uuid, b.carer_id ? Number(b.carer_id) : null, 'cancelled');
  }
  if (shouldReoffer) {
    emitToUsers([b.customer_user_id, b.carer_id], {
      type: 'booking.updated', bookingId: b.uuid, status: 'requested', note: 'Caregiver cancelled — finding next nearest caregiver',
    });
    await advanceBookingOffers(b.id, 'Assigned caregiver cancelled');
  } else {
    emitToUsers([b.customer_user_id, b.carer_id], { type: 'booking.updated', bookingId: b.uuid, status: 'cancelled' });
    if (cancelledOfferCarers.length > 0) {
      emitToUsers(cancelledOfferCarers, { type: 'offer.updated', bookingId: b.uuid, status: 'cancelled' }, false);
    }
  }

  const updated = await getBookingDetailById(b.id, user);
  return { booking: updated, cancellation: fee };
}

/** Reschedule booking to a new future slot (re-starts offers in a new attempt round). */
export async function rescheduleBooking(bookingUuid: string, customerUserId: number, nextStartAt: Date, nextDurationMin?: number) {
  const b = await one<any>(
    `SELECT b.*, COALESCE(b.visit_lat, a.lat) AS lat, COALESCE(b.visit_lng, a.lng) AS lng
     FROM bookings b LEFT JOIN addresses a ON a.id = b.address_id
     WHERE b.uuid = :u AND b.customer_user_id = :cust`,
    { u: bookingUuid, cust: customerUserId },
  );
  if (!b) throw new ApiError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
  if (!['requested', 'accepted', 'expired'].includes(b.status)) {
    throw new ApiError(409, 'INVALID_STATUS', `Cannot reschedule a booking that is ${b.status}`);
  }

  const durationMin = nextDurationMin ?? b.duration_min;
  const { startAt, endAt } = validateWindow(nextStartAt, durationMin, false);

  // Check there is at least one eligible carer BEFORE modifying the booking.
  const candidates = await findNearestCandidates({
    lat: b.lat, lng: b.lng, serviceId: b.service_id, startAt, endAt, isEmergency: false,
  });
  if (candidates.length === 0) {
    throw new ApiError(409, 'NO_CARER_AVAILABLE', 'No caregivers are available for the new time slot');
  }

  const prevCarerId = b.carer_id ? Number(b.carer_id) : undefined;
  let cancelledOfferCarers: number[] = [];
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [pendingOffers] = (await conn.query("SELECT carer_id FROM booking_offers WHERE booking_id = :id AND status = 'pending'", { id: b.id })) as any;
    cancelledOfferCarers = pendingOffers.map((o: any) => Number(o.carer_id));
    await conn.query("UPDATE booking_offers SET status = 'cancelled' WHERE booking_id = :id AND status = 'pending'", { id: b.id });
    await conn.query(
      `UPDATE bookings
       SET start_at = :start, end_at = :end, duration_min = :dur,
           carer_id = NULL, status = 'requested', is_emergency = 0, surge_pct = 0,
           offer_round = offer_round + 1, checkin_otp = NULL, accepted_at = NULL,
           payment_status = IF(payment_mode = 'cash', 'cash_due', 'pending')
       WHERE id = :id`,
      { start: startAt, end: endAt, dur: durationMin, id: b.id },
    );
    await logStatus(conn, b.id, b.status, 'requested', customerUserId, 'PATIENT', `Rescheduled to ${startAt.toISOString()}`);
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }

  emitToUsers([customerUserId, prevCarerId], { type: 'booking.updated', bookingId: b.uuid, status: 'requested' });
  if (cancelledOfferCarers.length > 0) {
    emitToUsers(cancelledOfferCarers, { type: 'offer.updated', bookingId: b.uuid, status: 'cancelled' }, false);
  }

  // Prefer the previously assigned carer if they are eligible for the new slot; else nearest.
  await advanceBookingOffers(b.id, 'Rescheduled', prevCarerId);
  return getBookingDetailById(b.id, { id: customerUserId, uuid: '', roles: ['PATIENT'] });
}

/** Expire all pending offers whose timer ran out and auto-offer to the next nearest carer. */
export async function expireDueOffers() {
  const due = await query<{ id: number; uuid: string; booking_id: number; carer_id: number }>(
    "SELECT id, uuid, booking_id, carer_id FROM booking_offers WHERE status = 'pending' AND expires_at <= UTC_TIMESTAMP() ORDER BY expires_at ASC LIMIT 100",
  );
  let processed = 0;
  for (const row of due) {
    const r = await exec("UPDATE booking_offers SET status = 'expired' WHERE id = :id AND status = 'pending'", { id: row.id });
    if (r.affectedRows === 1) {
      processed++;
      emitToUsers([row.carer_id], { type: 'offer.updated', offerId: row.uuid, status: 'expired' }, false);
      await advanceBookingOffers(row.booking_id, 'Offer timed out');
    }
  }
  return { checked: due.length, expired: processed };
}

function canViewerSeeFullAddress(b: any, user: AuthUser): boolean {
  if (user.roles.includes('ADMIN') || user.roles.includes('SUPPORT')) return true;
  if (b.customer_user_id === user.id) return true;
  // Critical privacy rule: carer sees full address ONLY after acceptance (and only if they are the assigned carer).
  if (b.carer_id === user.id && ['accepted', 'on_the_way', 'in_progress', 'completed'].includes(b.status)) {
    return true;
  }
  return false;
}

const ACTIVE_CONTACT_STATUSES = ['accepted', 'on_the_way', 'in_progress'];

function serializeBooking(b: any, user: AuthUser, opts: { activeOffer?: any; offerAttempts?: any[]; history?: any[] } = {}) {
  const fullAddress = canViewerSeeFullAddress(b, user);
  const isCustomer = b.customer_user_id === user.id;
  const isAssignedCarer = b.carer_id === user.id;
  const isAdmin = user.roles.includes('ADMIN');
  const isAdminOrSupport = isAdmin || user.roles.includes('SUPPORT');
  const contactActive = ACTIVE_CONTACT_STATUSES.includes(b.status);

  // Privacy rule: direct phone numbers unlock ONLY while visit is active (accepted / on_the_way / in_progress).
  const showCarerPhone = !!b.carer_uuid && (isAdminOrSupport || isAssignedCarer || (isCustomer && contactActive));
  const showCustomerPhone = isAdminOrSupport || isCustomer || (isAssignedCarer && contactActive);
  const showRecipientPhone = isAdminOrSupport || isCustomer || (isAssignedCarer && contactActive);

  return {
    id: b.uuid,
    status: b.status as BookingStatus,
    mode: b.booking_mode,
    startAt: b.start_at,
    endAt: b.end_at,
    durationMin: b.duration_min,
    isEmergency: !!b.is_emergency,
    notes: b.notes,
    bookedFor: (b.booked_for ?? 'self') as 'self' | 'other',
    recipient: b.booked_for === 'other'
      ? {
          name: fullAddress ? (b.visit_contact_name || b.recipient_name) : shortName(b.visit_contact_name || b.recipient_name),
          relation: b.recipient_relation,
          phone: showRecipientPhone ? (b.visit_contact_phone || b.recipient_phone) : null,
          ...(isAssignedCarer && showRecipientPhone && (b.visit_contact_phone || b.recipient_phone)
            ? { contactMasked: maskIndianPhone(b.visit_contact_phone || b.recipient_phone) }
            : {}),
        }
      : null,
    service: {
      id: b.service_id,
      code: b.service_code,
      name: { en: b.service_name_en, hi: b.service_name_hi, gu: b.service_name_gu },
    },
    customer: {
      id: b.customer_uuid,
      name: fullAddress ? (b.customer_name || 'Patient') : shortName(b.customer_name),
      phone: showCustomerPhone ? b.customer_phone : null,
    },
    carer: b.carer_uuid
      ? {
          id: b.carer_uuid,
          name: fullAddress ? (b.carer_name || 'Caregiver') : shortName(b.carer_name),
          rating: Number(b.carer_rating ?? 0),
          phone: showCarerPhone ? b.carer_phone : null,
          contactMasked: maskIndianPhone(b.carer_phone),
        }
      : null,
    address: fullAddress
      ? {
          id: b.address_uuid ?? null,
          label: b.address_label || (b.city_name ? `Visit in ${b.city_name}` : 'Visit location'),
          houseFlat: b.house_flat ?? null,
          line1: b.line1,
          line2: b.line2 ?? null,
          landmark: b.landmark ?? null,
          area: b.area || b.city_name || 'Local area',
          city: b.city_name ?? null,
          state: b.state_name ?? null,
          pincode: b.pincode ?? null,
          lat: Number(b.lat),
          lng: Number(b.lng),
          released: true,
        }
      : {
          area: b.area || b.city_name || 'Local area',
          released: false,
        },
    pricing: {
      hourlyRatePaise: Number(b.hourly_rate_paise),
      servicePaise: Number(b.service_paise),
      surgePct: b.surge_pct,
      surgePaise: Number(b.surge_paise),
      totalPaise: Number(b.total_paise),
      commissionPct: b.commission_pct,
      commissionPaise: Number(b.commission_paise),
      carerEarningPaise: Number(b.carer_earning_paise),
    },
    paymentMode: b.payment_mode,
    paymentStatus: b.payment_status,
    // Visit check-in OTP is visible only to the patient (or admin) when accepted / on_the_way.
    checkinOtp: (isCustomer || isAdmin) && ['accepted', 'on_the_way'].includes(b.status) ? b.checkin_otp : null,
    cancellation: b.status === 'cancelled'
      ? { by: b.cancelled_by, reason: b.cancel_reason, feePaise: Number(b.cancel_fee_paise), at: b.cancelled_at }
      : null,
    review: b.review_uuid
      ? {
          id: b.review_uuid,
          rating: Number(b.review_rating),
          tags: Array.isArray(b.review_tags)
            ? b.review_tags
            : (typeof b.review_tags === 'string' ? (() => { try { return JSON.parse(b.review_tags); } catch { return []; } })() : []),
          comment: b.review_comment ?? null,
          createdAt: b.review_created_at,
        }
      : null,
    activeOffer: opts.activeOffer ?? null,
    offerAttempts: opts.offerAttempts,
    history: opts.history,
    createdAt: b.created_at,
  };
}

const BOOKING_SELECT = `
  SELECT b.*,
         s.code AS service_code, s.name_en AS service_name_en, s.name_hi AS service_name_hi, s.name_gu AS service_name_gu,
         cu.uuid AS customer_uuid, cu.full_name AS customer_name, cu.phone AS customer_phone,
         ca.uuid AS carer_uuid, ca.full_name AS carer_name, ca.phone AS carer_phone, cp.rating_avg AS carer_rating,
         a.uuid AS address_uuid,
         COALESCE(a.label, IF(b.visit_city IS NOT NULL, CONCAT('Visit in ', b.visit_city), 'Visit location')) AS address_label,
         COALESCE(b.visit_house_flat, a.house_flat) AS house_flat,
         COALESCE(b.visit_line1, a.line1) AS line1,
         a.line2 AS line2,
         COALESCE(b.visit_landmark, a.landmark) AS landmark,
         COALESCE(b.visit_area, a.area) AS area,
         COALESCE(b.visit_pincode, a.pincode) AS pincode,
         COALESCE(b.visit_lat, a.lat) AS lat,
         COALESCE(b.visit_lng, a.lng) AS lng,
         COALESCE(b.visit_city, a.city_name, ct.name) AS city_name,
         COALESCE(b.visit_state, a.state_name) AS state_name,
         br.uuid AS review_uuid, br.rating AS review_rating, br.tags AS review_tags, br.comment AS review_comment, br.created_at AS review_created_at
  FROM bookings b
  JOIN services s ON s.id = b.service_id
  JOIN users cu ON cu.id = b.customer_user_id
  LEFT JOIN users ca ON ca.id = b.carer_id
  LEFT JOIN carer_profiles cp ON cp.user_id = b.carer_id
  LEFT JOIN addresses a ON a.id = b.address_id
  LEFT JOIN cities ct ON ct.id = a.city_id
  LEFT JOIN booking_reviews br ON br.booking_id = b.id
`;

export async function getBookingDetailById(bookingId: number, user: AuthUser) {
  const b = await one<any>(`${BOOKING_SELECT} WHERE b.id = :id`, { id: bookingId });
  if (!b) throw new ApiError(404, 'BOOKING_NOT_FOUND', 'Booking not found');

  const isAdmin = user.roles.includes('ADMIN') || user.roles.includes('SUPPORT');
  const isOwner = b.customer_user_id === user.id || b.carer_id === user.id;
  if (!isAdmin && !isOwner) {
    const hasOffer = await one('SELECT 1 AS x FROM booking_offers WHERE booking_id = :bid AND carer_id = :cid LIMIT 1', { bid: b.id, cid: user.id });
    if (!hasOffer) throw new ApiError(403, 'FORBIDDEN', 'You do not have access to this booking');
  }

  const [offerRow, attemptRows, historyRows] = await Promise.all([
    one<any>(
      `SELECT o.uuid, o.rank_no, o.distance_km, o.status, o.offered_at, o.expires_at,
              GREATEST(0, TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), o.expires_at)) AS remaining_seconds,
              u.full_name AS carer_name
       FROM booking_offers o JOIN users u ON u.id = o.carer_id
       WHERE o.booking_id = :bid AND o.attempt_round = :round AND o.status = 'pending'
       ORDER BY o.id DESC LIMIT 1`,
      { bid: b.id, round: b.offer_round },
    ),
    (b.customer_user_id === user.id || isAdmin)
      ? query<any>(
          `SELECT o.rank_no, o.distance_km, o.status, o.offered_at, o.expires_at, u.full_name AS carer_name
           FROM booking_offers o JOIN users u ON u.id = o.carer_id
           WHERE o.booking_id = :bid AND o.attempt_round = :round
           ORDER BY o.rank_no ASC`,
          { bid: b.id, round: b.offer_round },
        )
      : Promise.resolve([]),
    query<any>(
      `SELECT from_status AS fromStatus, to_status AS toStatus, actor_role AS actorRole, note, created_at AS at
       FROM booking_status_history WHERE booking_id = :bid ORDER BY id ASC`,
      { bid: b.id },
    ),
  ]);

  const activeOffer = offerRow
    ? {
        offerId: offerRow.uuid,
        rankNo: offerRow.rank_no,
        maxTries: MAX_OFFER_TRIES,
        carerName: shortName(offerRow.carer_name),
        distanceKm: Number(offerRow.distance_km),
        expiresAt: offerRow.expires_at,
        remainingSeconds: Number(offerRow.remaining_seconds),
      }
    : null;

  const offerAttempts = attemptRows.map((a: any) => ({
    rankNo: a.rank_no,
    carerName: shortName(a.carer_name),
    distanceKm: Number(a.distance_km),
    status: a.status,
    offeredAt: a.offered_at,
    expiresAt: a.expires_at,
  }));

  return serializeBooking(b, user, { activeOffer, offerAttempts, history: historyRows });
}

export async function getBookingDetail(bookingUuid: string, user: AuthUser) {
  const row = await one<{ id: number }>('SELECT id FROM bookings WHERE uuid = :u', { u: bookingUuid });
  if (!row) throw new ApiError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
  return getBookingDetailById(row.id, user);
}

export async function listBookingsForUser(user: AuthUser, opts: { status?: string; limit?: number } = {}) {
  const limit = Math.min(opts.limit ?? 50, 100);
  // Strict role isolation: CARER only ever queries carer_id; PATIENT only ever queries customer_user_id.
  const asCarer = user.roles.includes('CARER') && !user.roles.includes('PATIENT');

  const where = asCarer ? 'b.carer_id = :uid' : 'b.customer_user_id = :uid';
  const rows = await query<any>(
    `${BOOKING_SELECT}
     WHERE ${where} AND (:status IS NULL OR b.status = :status)
     ORDER BY b.created_at DESC
     LIMIT :limit`,
    { uid: user.id, status: opts.status ?? null, limit },
  );

  // Attach active pending offer summary for any 'requested' bookings so My Bookings shows live status.
  const requestedIds = rows.filter((r) => r.status === 'requested').map((r) => r.id);
  const offerByBooking = new Map<number, any>();
  if (requestedIds.length > 0) {
    const offers = await query<any>(
      `SELECT o.booking_id, o.uuid, o.rank_no, o.distance_km, o.expires_at,
              GREATEST(0, TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), o.expires_at)) AS remaining_seconds,
              u.full_name AS carer_name
       FROM booking_offers o
       JOIN bookings b ON b.id = o.booking_id AND o.attempt_round = b.offer_round
       JOIN users u ON u.id = o.carer_id
       WHERE o.booking_id IN (:ids) AND o.status = 'pending'`,
      { ids: requestedIds },
    );
    for (const o of offers) {
      offerByBooking.set(Number(o.booking_id), {
        offerId: o.uuid,
        rankNo: o.rank_no,
        maxTries: MAX_OFFER_TRIES,
        carerName: shortName(o.carer_name),
        distanceKm: Number(o.distance_km),
        expiresAt: o.expires_at,
        remainingSeconds: Number(o.remaining_seconds),
      });
    }
  }

  return rows.map((b) => serializeBooking(b, user, { activeOffer: offerByBooking.get(Number(b.id)) ?? null }));
}
