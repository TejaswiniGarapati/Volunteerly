import React from 'react';
import {
  AlertCircle,
  ArrowRight,
  CalendarX2,
  CheckCircle2,
  Clock,
  HeartHandshake,
  Info,
  Users,
} from 'lucide-react';
import type {RegistrationNotice} from '../utils/registrationMessages';

interface RegistrationNoticeCardProps {
  notice: RegistrationNotice;
  onExplore?: () => void;
  onJoinWaitlist?: () => void;
  joiningWaitlist?: boolean;
  compact?: boolean;
}

const TONE_STYLES: Record<
  RegistrationNotice['tone'],
  {container: string; iconWrap: string; title: string; body: string; btn: string}
> = {
  success: {
    container: 'border-emerald-200 bg-emerald-50/90',
    iconWrap: 'bg-emerald-100 text-emerald-700',
    title: 'text-emerald-950',
    body: 'text-emerald-900/90',
    btn: 'bg-emerald-700 hover:bg-emerald-800 text-white',
  },
  warning: {
    container: 'border-amber-200 bg-amber-50/95',
    iconWrap: 'bg-amber-100 text-amber-800',
    title: 'text-amber-950',
    body: 'text-amber-900/90',
    btn: 'bg-amber-700 hover:bg-amber-800 text-white',
  },
  info: {
    container: 'border-sky-200 bg-sky-50/90',
    iconWrap: 'bg-sky-100 text-sky-700',
    title: 'text-sky-950',
    body: 'text-sky-900/90',
    btn: 'bg-sky-700 hover:bg-sky-800 text-white',
  },
  neutral: {
    container: 'border-[#DCDCD4] bg-[#F5F5F2]',
    iconWrap: 'bg-[#E8E8E0] text-[#454A44]',
    title: 'text-[#1C1E1C]',
    body: 'text-[#4F544E]',
    btn: 'bg-[#1C1E1C] hover:bg-[#313631] text-white',
  },
  error: {
    container: 'border-rose-200 bg-rose-50/90',
    iconWrap: 'bg-rose-100 text-rose-700',
    title: 'text-rose-950',
    body: 'text-rose-900/90',
    btn: 'bg-rose-700 hover:bg-rose-800 text-white',
  },
};

function NoticeIcon({code}: {code: RegistrationNotice['code']}) {
  switch (code) {
    case 'SUBMITTED':
      return <CheckCircle2 className="h-5 w-5" />;
    case 'WAITLIST_AVAILABLE':
    case 'WAITLISTED':
      return <Users className="h-5 w-5" />;
    case 'APPLICATIONS_CLOSED':
      return <CalendarX2 className="h-5 w-5" />;
    case 'APPLICATIONS_NOT_OPEN':
      return <Clock className="h-5 w-5" />;
    case 'EVENT_FULL':
    case 'WAITLIST_FULL':
      return <HeartHandshake className="h-5 w-5" />;
    case 'EVENT_CANCELLED':
    case 'NOT_ELIGIBLE':
      return <AlertCircle className="h-5 w-5" />;
    default:
      return <Info className="h-5 w-5" />;
  }
}

export const RegistrationNoticeCard: React.FC<RegistrationNoticeCardProps> = ({
  notice,
  onExplore,
  onJoinWaitlist,
  joiningWaitlist = false,
  compact = false,
}) => {
  const style = TONE_STYLES[notice.tone] || TONE_STYLES.info;

  return (
    <div
      className={`rounded-xl border ${style.container} ${
        compact ? 'p-3.5' : 'p-5'
      } transition-colors`}
      role="status"
      aria-live="polite"
    >
      <div className="flex items-start gap-3.5">
        <div
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${style.iconWrap}`}
        >
          <NoticeIcon code={notice.code} />
        </div>
        <div className="min-w-0 flex-1 space-y-1.5">
          <h4 className={`text-sm font-semibold ${style.title}`}>{notice.title}</h4>
          <p className={`text-sm leading-relaxed ${style.body}`}>{notice.message}</p>
          {(onJoinWaitlist && notice.code === 'WAITLIST_AVAILABLE') || onExplore ? (
            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              {onJoinWaitlist && notice.code === 'WAITLIST_AVAILABLE' && (
                <button
                  type="button"
                  disabled={joiningWaitlist}
                  onClick={onJoinWaitlist}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#2E5D46] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#234736] disabled:opacity-60"
                >
                  {joiningWaitlist ? 'Joining Waitlist...' : 'Join Waitlist'}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
              {onExplore && (
                <button
                  type="button"
                  onClick={onExplore}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                    notice.code === 'WAITLIST_AVAILABLE' && onJoinWaitlist
                      ? 'border border-[#C9C9C0] bg-white text-[#2D312C] hover:bg-[#F3F3EF]'
                      : style.btn
                  }`}
                >
                  {notice.code === 'WAITLIST_AVAILABLE' && onJoinWaitlist
                    ? 'Explore Other Events'
                    : notice.actionLabel}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
};
