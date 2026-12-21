import type { Award, EventType, ReplayEvent } from '@convoy/core';
import type { IconName } from '../components/Icon';

export const EVENT_ICON: Record<EventType, IconName> = {
  start: 'motorcycle',
  assembled: 'users',
  stop: 'chai',
  split: 'split',
  regroup: 'regroup',
  lead: 'crown',
  climb: 'mountain',
  gap: 'warning',
  photo: 'camera',
  finish: 'flag',
};

export const AWARD_ICON: Record<Award['icon'], IconName> = {
  lead: 'crown',
  sweep: 'helmet',
  chai: 'chai',
  photo: 'camera',
  climb: 'mountain',
  distance: 'route',
  early: 'sunrise',
};

/** Roadside stops by a few riders get a clock; shared stops get the chai glass. */
export function eventIcon(e: ReplayEvent, riders: number): IconName {
  if (e.type === 'stop' && (e.riderIds?.length ?? 0) < Math.max(2, Math.ceil(riders * 0.6))) return 'clock';
  return EVENT_ICON[e.type];
}
