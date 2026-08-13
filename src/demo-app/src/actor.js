// The one signed-in person, held in one place.
//
// A browser-local app has exactly one current user, so threading an actor
// argument through every store function would add noise without adding
// safety — a caller that forgot to pass it would silently bypass the check.
// Instead the write paths read the current actor from here, and refuse when
// there is none. See roles.js on why this guides workflow rather than
// enforcing access control.
import { can, requirePermission, requireReview, canReviewRecord } from './roles.js';

let current = null;

export function setCurrentActor(actor) {
  current = actor ? { roleId: actor.roleId ?? actor.id ?? null, name: actor.name ?? null } : null;
  return current;
}
export const getCurrentActor = () => current;
export const currentActorName = () => current?.name ?? null;

/** Convenience wrappers so stores do not each import both modules. */
export const actorCan = permission => can(current, permission);
export const requireActor = (permission, what) => requirePermission(current, permission, what);
export const requireActorReview = record => requireReview(current, record);
export const actorCanReview = record => canReviewRecord(current, record);
