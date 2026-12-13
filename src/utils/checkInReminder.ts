import { useStore } from '@/store/useStore';
import { guestStillIn, stillInMessage } from '@/utils/availabilityUtils';

/**
 * Reservations are saved with only name, mobile, dates and room. When the
 * guest checks in, remind the desk about a missing address or ID proof, but
 * let it continue (owner's rule, 5 Dec 2026). True when the desk goes on.
 */
export function confirmMissingDetails(b: { id?: string; roomNos?: string[]; guestName?: string; address?: string; identityProofType?: string } | undefined): boolean {
  if (!b) return true;
  // The last guest is still in one of the rooms: no check-in until they leave (14 Dec 2026).
  if (b.roomNos?.length) {
    const hit = guestStillIn(b.roomNos, useStore.getState().bookings, b.id);
    if (hit) {
      window.alert(stillInMessage(hit));
      return false;
    }
  }
  const missing = [!b.address?.trim() && 'address', !b.identityProofType?.trim() && 'ID proof'].filter(Boolean);
  if (missing.length === 0) return true;
  return window.confirm(`${b.guestName || 'This guest'} has no ${missing.join(' or ')} yet. Check in anyway? You can add it later with Edit.`);
}
