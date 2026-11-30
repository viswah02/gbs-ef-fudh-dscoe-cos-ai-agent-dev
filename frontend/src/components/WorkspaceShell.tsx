import {
  Accordion,
  AccordionHeader,
  AccordionItem,
  AccordionPanel,
  Breadcrumb,
  BreadcrumbButton,
  BreadcrumbDivider,
  BreadcrumbItem,
  Button,
  Caption1,
  Dropdown,
  DrawerBody,
  DrawerHeaderTitle,
  Input,
  InlineDrawer,
  Label,
  Menu,
  MenuDivider,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  Option,
  Popover,
  PopoverSurface,
  PopoverTrigger,
  Skeleton,
  SkeletonItem,
  Spinner,
  Subtitle2,
  Textarea,
  Title1,
  Tooltip,
  mergeClasses,
  makeStyles,
} from '@fluentui/react-components';
import { ArrowExpandRegular, ArrowMinimizeRegular, ArrowResetRegular, ChatRegular, CheckmarkRegular, ChevronDownRegular, ChevronLeftRegular, ChevronRightRegular, CopyRegular, DatabaseRegular, DismissRegular, LightbulbRegular, QuestionCircleRegular, SearchRegular, SendRegular, SignOutRegular, ThumbDislikeRegular, ThumbLikeRegular } from '@fluentui/react-icons';
import { Fragment, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';

import { AgentAnswer, MarkdownText } from './AgentAnswer';
import { BrandMark } from './BrandMark';
import {
  isDeveloperServiceAccountEnabled,
  runDeveloperServiceAccountAgentStream,
  AgentStreamRequestError,
  runAuthenticatedAgentStream,
  submitAnswerFeedback,
  type ChatAgentAnswer,
  type ChatConversationMessage,
  type FeedbackRating,
  type FeedbackReason,
  type AgentProgressEvent,
  type AgentTextDeltaEvent,
} from '../services/agentPreview';
import {
  getAnomalyReport,
  isDeveloperLiveReportEnabled,
  type AnomalyReportDriver,
  type AnomalyReportRow,
  type AnomalyReportResponse,
  type AnomalyScopeInfluence,
  type ReportScopeLevel,
} from '../services/anomalyReport';

type Geography = 'Global' | 'Europe cluster' | 'LATAM cluster' | 'France' | 'Argentina' | 'Uruguay' | 'Paraguay';
type PeriodBasis = 'YTD' | 'PTD';
type SeverityFilter = NonNullable<AnomalyReportRow['severity']>;
type ChatState = 'initial' | 'loading' | 'in_progress' | 'answer' | 'access_denied' | 'reauthentication_required' | 'error';
type FeedbackState = 'idle' | 'submitting' | 'submitted' | 'error' | 'preview';
type ReportState = 'initial' | 'loading' | 'ready' | 'not_supported' | 'error';
type GeographyGroup = 'Europe' | 'LATAM';
type ReportingPeriod = 'AP1' | 'AP2' | 'AP3' | 'AP4' | 'AP5' | 'AP6' | 'AP7' | 'AP8' | 'AP9' | 'AP10' | 'AP11' | 'AP12';
type PeriodSeverity = 'CRITICAL' | 'WARNING' | 'WATCH' | 'NONE';

const reportingYear = 2026;
const reportingPeriods: ReportingPeriod[] = ['AP1', 'AP2', 'AP3', 'AP4', 'AP5', 'AP6', 'AP7', 'AP8', 'AP9', 'AP10', 'AP11', 'AP12'];

const DEFAULT_CHAT_WIDTH = 640;
const MIN_CHAT_WIDTH = 400;
const MAX_DOCKED_CHAT_WIDTH = 860;

function getMaxChatWidth(): number {
  if (typeof window === 'undefined') {
    return MAX_DOCKED_CHAT_WIDTH;
  }
  return Math.max(MIN_CHAT_WIDTH, Math.min(MAX_DOCKED_CHAT_WIDTH, Math.floor(window.innerWidth * 0.55)));
}

const geographyMarkets: Record<GeographyGroup, Geography[]> = {
  Europe: ['France'],
  LATAM: ['Argentina', 'Uruguay', 'Paraguay'],
};

const allGeographyMarkets: Geography[] = [...geographyMarkets.Europe, ...geographyMarkets.LATAM];

function permittedMarkets(group: GeographyGroup, allowedMarkets: string[]): Geography[] {
  return geographyMarkets[group].filter((market) => allowedMarkets.includes(market));
}

function isClusterPermitted(group: GeographyGroup, allowedMarkets: string[]): boolean {
  return geographyMarkets[group].every((market) => allowedMarkets.includes(market));
}

// A cluster of one permitted market would only duplicate that market's own option.
function isClusterSelectable(group: GeographyGroup, allowedMarkets: string[]): boolean {
  return geographyMarkets[group].length > 1 && isClusterPermitted(group, allowedMarkets);
}

function isGlobalPermitted(allowedMarkets: string[]): boolean {
  return allGeographyMarkets.every((market) => allowedMarkets.includes(market));
}

function isGeographyPermitted(geography: Geography, allowedMarkets: string[]): boolean {
  if (geography === 'Global') {
    return isGlobalPermitted(allowedMarkets);
  }
  if (geography.endsWith(' cluster')) {
    const group = geography.slice(0, -' cluster'.length) as GeographyGroup;
    return group in geographyMarkets && isClusterPermitted(group, allowedMarkets);
  }
  return allowedMarkets.includes(geography);
}

/** The broadest geography the signed-in user is entitled to read. */
function broadestPermittedGeography(allowedMarkets: string[]): Geography {
  if (isGlobalPermitted(allowedMarkets)) {
    return 'Global';
  }
  const permitted = allGeographyMarkets.filter((market) => allowedMarkets.includes(market));
  if (permitted.length === 1) {
    return permitted[0];
  }
  const groups = (Object.keys(geographyMarkets) as GeographyGroup[])
    .filter((group) => permittedMarkets(group, allowedMarkets).length > 0);
  if (groups.length === 1 && isClusterPermitted(groups[0], allowedMarkets)) {
    return `${groups[0]} cluster` as Geography;
  }
  return permitted[0] ?? 'Global';
}

interface ChatTurn {
  question: string;
  answer: ChatAgentAnswer;
}

export interface WorkspaceIdentity {
  name: string;
  /** Governed CoS AI profile code, or null when Snowflake resolved no assignment. */
  profileCode: string | null;
  scopeLabel: string | null;
  allowedMarkets: string[];
}

interface WorkspaceShellProps {
  onSignOut: () => void;
  onReauthenticate?: () => void;
  getAccessToken?: () => Promise<string>;
  identity?: WorkspaceIdentity;
}

const useStyles = makeStyles({
  application: {
    minHeight: '100vh', color: '#0D1B3E', fontFamily: 'DM Sans, sans-serif', backgroundColor: '#F4F7FB',
    backgroundImage: 'radial-gradient(ellipse 80% 60% at 20% 10%, rgba(0, 149, 218, 0.05) 0%, transparent 60%), radial-gradient(ellipse 60% 50% at 80% 80%, rgba(13, 27, 111, 0.04) 0%, transparent 50%)',
  },
  masthead: {
    position: 'sticky', top: 0, zIndex: 1, minHeight: '60px', display: 'flex', alignItems: 'center', gap: '18px', padding: '0 36px', color: '#FFFFFF',
    backgroundColor: '#0D1B6F', backgroundImage: 'linear-gradient(135deg, #0D1B6F 0%, #0A1455 50%, #081040 100%)', borderBottom: '1px solid rgba(0, 149, 218, 0.22)', boxShadow: '0 4px 20px rgba(13, 27, 111, 0.25)',
    '@media (max-width: 600px)': { padding: '0 20px' },
  },
  workspaceBody: { display: 'flex', alignItems: 'flex-start', width: '100%' },
  brand: { display: 'flex', alignItems: 'center', gap: '10px' },
  brandTitle: { color: '#FFFFFF', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '18px', fontWeight: 700 },
  sessionButton: { marginLeft: 'auto', color: 'rgba(255, 255, 255, 0.72)', fontFamily: 'DM Sans, sans-serif', fontSize: '12px' },
  identityButton: { minHeight: '48px', marginLeft: 'auto', justifyContent: 'flex-end', gap: '11px', padding: '4px 5px 4px 10px', color: '#FFFFFF', backgroundColor: 'transparent', borderRadius: '8px', ':hover': { color: '#FFFFFF', backgroundColor: 'rgba(255, 255, 255, 0.08)' }, ':active': { color: '#FFFFFF', backgroundColor: 'rgba(255, 255, 255, 0.12)' } },
  identityText: { display: 'grid', gap: '1px', textAlign: 'right', '@media (max-width: 520px)': { display: 'none' } },
  identityName: { color: '#FFFFFF', fontFamily: 'DM Sans, sans-serif', fontSize: '12px', fontWeight: 700, lineHeight: 1.25 },
  identityProfile: { color: 'rgba(255, 255, 255, 0.64)', fontFamily: 'DM Sans, sans-serif', fontSize: '10px', fontWeight: 600, lineHeight: 1.25 },
  identityAvatar: { width: '36px', height: '36px', display: 'grid', flexShrink: 0, placeItems: 'center', color: '#FFFFFF', backgroundColor: '#0078D4', border: '1px solid rgba(255, 255, 255, 0.18)', borderRadius: '50%', boxShadow: '0 3px 10px rgba(0, 120, 212, 0.34)', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '11px', fontWeight: 800 },
  identityMenu: { minWidth: '268px', padding: '6px' },
  identityCard: { display: 'flex', alignItems: 'center', gap: '12px', padding: '10px 12px 12px' },
  identityCardAvatar: { width: '44px', height: '44px', display: 'grid', flexShrink: 0, placeItems: 'center', color: '#FFFFFF', backgroundColor: '#0078D4', borderRadius: '50%', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '14px', fontWeight: 800 },
  identityCardText: { display: 'grid', minWidth: 0, gap: '3px' },
  identityCardName: { color: '#0D1B3E', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '14px', fontWeight: 700 },
  identityCardScope: { color: '#4A5C7A', fontSize: '11px' },
  identityMarkets: { display: 'flex', flexWrap: 'wrap', gap: '4px', padding: '0 12px 10px' },
  identityMarketChip: { padding: '2px 8px', color: '#0058A4', backgroundColor: '#EBF5FF', border: '1px solid rgba(0, 88, 164, 0.16)', borderRadius: '999px', fontFamily: 'DM Sans, sans-serif', fontSize: '10px', fontWeight: 600 },
  identityScopeNotice: { display: 'block', padding: '0 12px 10px', color: '#A4262C', fontSize: '11px' },
  page: { flex: '1 1 auto', minWidth: 0, maxWidth: '1360px', margin: '0 auto', padding: '36px 40px 96px', '@media (max-width: 760px)': { padding: '24px 20px 88px' } },
  pageHeader: { display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: '20px', marginBottom: '24px', '@media (max-width: 860px)': { alignItems: 'stretch', flexDirection: 'column' } },
  eyebrow: { color: '#0095DA', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '10px', fontWeight: 700, letterSpacing: '0.7px', textTransform: 'uppercase' },
  title: { display: 'block', marginTop: '5px', color: '#0D1B3E', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '24px', fontWeight: 700 },
  controls: { display: 'flex', alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap', gap: '8px' },
  select: { minWidth: '150px', color: '#0D1B3E', backgroundColor: 'rgba(255, 255, 255, 0.86)', border: '1px solid rgba(13, 27, 111, 0.1)', fontFamily: 'DM Sans, sans-serif', fontSize: '12px' },
  geographyTrigger: { width: '150px', minWidth: '150px', height: '38px', justifyContent: 'space-between', color: '#0D1B3E', backgroundColor: '#FFFFFF', border: '1px solid #DFE5EE', borderRadius: '12px', boxShadow: '0 2px 6px rgba(13, 27, 62, 0.06)', fontFamily: 'DM Sans, sans-serif', fontSize: '12px', fontWeight: 400, ':hover': { color: '#0D1B3E', backgroundColor: '#FFFFFF', border: '1px solid #D3DAE6' }, ':active': { color: '#0D1B3E', backgroundColor: '#F8FAFD', border: '1px solid #C8D2E1' }, ':focus-visible': { outline: '2px solid #0095DA', outlineOffset: '2px' } },
  geographyPopover: { width: '280px', padding: 0, overflow: 'hidden', backgroundColor: '#FFFFFF', border: '1px solid rgba(13, 27, 111, 0.1)', borderRadius: '6px', boxShadow: '0 4px 16px rgba(13, 27, 111, 0.1)' },
  geographyBreadcrumbs: { boxSizing: 'border-box', minHeight: '45px', padding: '6px 12px', backgroundColor: '#F8FAFD', borderBottom: '1px solid rgba(13, 27, 111, 0.08)' },
  geographyBreadcrumbButton: { minWidth: 0, color: '#0D1B3E', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '14px', fontWeight: 700 },
  geographyList: { display: 'grid', gap: '1px', padding: '6px' },
  geographyOption: { minHeight: '38px', justifyContent: 'flex-start', padding: '6px 9px', color: '#0D1B3E', borderRadius: '4px', fontFamily: 'DM Sans, sans-serif', fontSize: '12px', ':hover': { backgroundColor: '#F4F7FB' } },
  geographyOptionSelected: { color: '#0058A4', backgroundColor: '#EBF5FF', fontWeight: 700 },
  geographyOptionLabel: { display: 'grid', flex: 1, gap: '1px', textAlign: 'left' },
  geographyOptionMeta: { color: '#8B9BB5', fontSize: '10px', fontWeight: 400 },
  geographyOptionIcon: { width: '15px', height: '15px', marginLeft: 'auto', color: '#0058A4' },
  filterPickerSearch: { boxSizing: 'border-box', padding: '8px', borderBottom: '1px solid rgba(13, 27, 111, 0.08)' },
  filterPickerSearchInput: { width: '100%' },
  filterPickerList: { maxHeight: '260px', overflowY: 'auto' },
  filterPickerEmpty: { padding: '14px 9px', color: '#8B9BB5', fontSize: '11px', textAlign: 'center' },
  periodTrigger: { width: '150px', minWidth: '150px', height: '38px', justifyContent: 'space-between', color: '#0D1B3E', backgroundColor: '#FFFFFF', border: '1px solid #DFE5EE', borderRadius: '12px', boxShadow: '0 2px 6px rgba(13, 27, 62, 0.06)', fontFamily: 'DM Sans, sans-serif', fontSize: '12px', fontWeight: 400, ':hover': { color: '#0D1B3E', backgroundColor: '#FFFFFF', border: '1px solid #D3DAE6' }, ':active': { color: '#0D1B3E', backgroundColor: '#F8FAFD', border: '1px solid #C8D2E1' }, ':focus-visible': { outline: '2px solid #0095DA', outlineOffset: '2px' } },
  periodPopover: { width: '280px', padding: 0, overflow: 'hidden', backgroundColor: '#FFFFFF', border: '1px solid rgba(13, 27, 111, 0.1)', borderRadius: '6px', boxShadow: '0 4px 16px rgba(13, 27, 111, 0.1)' },
  periodYearHeader: { minHeight: '45px', display: 'grid', gridTemplateColumns: '32px 1fr 32px', alignItems: 'center', gap: '8px', padding: '6px 8px', backgroundColor: '#F8FAFD', borderBottom: '1px solid rgba(13, 27, 111, 0.08)' },
  periodYear: { color: '#0D1B3E', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '14px', fontWeight: 700, textAlign: 'center' },
  periodYearButton: { width: '30px', minWidth: '30px', height: '30px', color: '#8B9BB5', borderRadius: '4px' },
  periodGrid: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '4px', padding: '8px' },
  periodOption: { minWidth: 0, width: '100%', height: '56px', padding: 0, color: '#3D4F6F', borderRadius: '4px', fontFamily: 'DM Sans, sans-serif', fontSize: '11px', fontWeight: 700, ':hover': { color: '#0058A4', backgroundColor: '#F4F7FB' } },
  periodOptionSelected: { color: '#0058A4', backgroundColor: '#EBF5FF' },
  periodOptionContent: { width: '100%', height: '100%', display: 'grid', gridTemplateRows: '1fr 1fr', placeItems: 'center' },
  periodSeveritySlot: { alignSelf: 'end', minHeight: '9px', display: 'grid', placeItems: 'center', paddingBottom: '3px' },
  periodOptionLabel: { alignSelf: 'start', paddingTop: '3px' },
  periodSeverityDot: { width: '7px', height: '7px', borderRadius: '50%' },
  periodCriticalDot: { backgroundColor: '#E2897A', boxShadow: '0 0 0 2px rgba(226, 137, 122, 0.18)' },
  periodWarningDot: { backgroundColor: '#E8B968', boxShadow: '0 0 0 2px rgba(232, 185, 104, 0.18)' },
  periodWatchDot: { backgroundColor: '#5FB99B', boxShadow: '0 0 0 2px rgba(95, 185, 155, 0.18)' },
  periodNoneDot: { backgroundColor: '#B4C0D1' },
  kpiGrid: { display: 'grid', gridTemplateColumns: '1fr', gap: '18px', marginBottom: '28px', '@media (min-width: 521px) and (max-width: 900px)': { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }, '@media (min-width: 901px)': { gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' } },
  kpiCard: { boxSizing: 'border-box', minHeight: '138px', display: 'grid', alignContent: 'space-between', gap: '16px', padding: '22px 24px', backgroundColor: '#FFFFFF', border: '1px solid #DFE5EE', borderRadius: '12px', boxShadow: '0 2px 6px rgba(13, 27, 62, 0.06)' },
  kpiLabel: { color: '#8B9BB5', fontFamily: 'DM Sans, sans-serif', fontSize: '10px', fontWeight: 700, letterSpacing: 0, textTransform: 'uppercase' },
  kpiValue: { overflowWrap: 'anywhere', color: '#0D1B6F', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '27px', fontWeight: 800, lineHeight: 1.08, letterSpacing: 0 },
  kpiValueText: { fontSize: '21px', lineHeight: 1.15 },
  kpiDetail: { color: '#8B9BB5', fontSize: '11px', fontWeight: 600, lineHeight: 1.4 },
  kpiSkeletonValue: { display: 'block', width: '58%' },
  kpiSkeletonDetail: { display: 'block', width: '82%' },
  sectionTitle: { display: 'flex', alignItems: 'center', gap: '9px', marginBottom: '14px', color: '#0D1B3E', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '17px', fontWeight: 700 },
  sectionIcon: { width: '20px', height: '20px', color: '#0095DA' },
  statusBar: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '18px', padding: '14px 20px', marginBottom: '18px', backgroundColor: 'rgba(255, 255, 255, 0.9)', border: '1px solid rgba(13, 27, 111, 0.08)', borderRadius: '12px', boxShadow: '0 1px 3px rgba(13, 27, 111, 0.04)' },
  severityItem: { display: 'flex', alignItems: 'center', gap: '7px', color: '#3D4F6F', fontSize: '12px', fontWeight: 600 },
  severityCount: { color: '#0D1B3E', fontWeight: 800 },
  severityDot: { width: '9px', height: '9px', borderRadius: '50%' },
  criticalDot: { backgroundColor: '#E2897A', boxShadow: '0 0 0 3px rgba(226, 137, 122, 0.16)' },
  warningDot: { backgroundColor: '#E8B968', boxShadow: '0 0 0 3px rgba(232, 185, 104, 0.16)' },
  watchDot: { backgroundColor: '#5FB99B', boxShadow: '0 0 0 3px rgba(95, 185, 155, 0.16)' },
  immaterialDot: { backgroundColor: '#FFFFFF', border: '1px solid #B4C0D1', boxShadow: '0 0 0 3px rgba(180, 192, 209, 0.15)' },
  statusDivider: { width: '1px', height: '22px', backgroundColor: '#E3E9F2', '@media (max-width: 560px)': { display: 'none' } },
  timestamp: { marginLeft: 'auto', color: '#8B9BB5', fontSize: '11px', '@media (max-width: 700px)': { width: '100%', marginLeft: 0 } },
  briefing: { padding: '22px 24px', marginBottom: '14px', backgroundColor: 'rgba(255, 255, 255, 0.84)', borderLeft: '4px solid #0095DA', borderRadius: '12px', boxShadow: '0 1px 3px rgba(13, 27, 111, 0.04)' },
  briefingTitle: { color: '#0058A4', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '11px', fontWeight: 700, letterSpacing: '0.6px', textTransform: 'uppercase' },
  briefingText: { display: 'grid', gap: '10px', marginTop: '9px', color: '#3D4F6F', fontSize: '13px', lineHeight: '1.7' },
  briefingParagraph: { margin: 0, maxWidth: '1100px' },
  briefingCode: { padding: '1px 4px', color: '#0058A4', backgroundColor: '#EAF1FA', borderRadius: '3px', fontFamily: 'Consolas, monospace', fontSize: '0.92em' },
  briefingSkeleton: { display: 'grid', gap: '10px', marginTop: '13px' },
  briefingSkeletonLong: { display: 'block', width: '94%' },
  briefingSkeletonMedium: { display: 'block', width: '82%' },
  briefingSkeletonShort: { display: 'block', width: '61%' },
  influenceHeader: { display: 'grid', gridTemplateColumns: 'minmax(180px, 1fr) minmax(220px, 1.4fr) minmax(190px, 1.2fr) minmax(190px, 1.2fr)', gap: '18px', padding: '13px 20px', color: '#8B9BB5', backgroundColor: '#F8FAFD', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '9px', fontWeight: 700, letterSpacing: '0.7px', textTransform: 'uppercase', '@media (max-width: 820px)': { display: 'none' } },
  influenceItem: { position: 'relative', borderBottom: '1px solid rgba(13, 27, 111, 0.06)' },
  influenceRow: { width: '100%', display: 'grid', gridTemplateColumns: 'minmax(180px, 1fr) minmax(220px, 1.4fr) minmax(190px, 1.2fr) minmax(190px, 1.2fr)', gap: '18px', alignItems: 'center', padding: '18px 64px 18px 20px', color: '#0D1B3E', backgroundColor: '#FFFFFF', border: 'none', textAlign: 'left', fontFamily: 'DM Sans, sans-serif', '@media (max-width: 820px)': { gridTemplateColumns: '1fr', gap: '12px' } },
  influenceName: { display: 'flex', alignItems: 'center' },
  influenceDrillDown: { position: 'absolute', top: '22px', right: '16px', width: '34px', minWidth: '34px', height: '34px', color: '#0058A4', backgroundColor: '#EBF5FF', border: '1px solid rgba(0, 88, 164, 0.16)', borderRadius: '7px' },
  influenceContribution: { display: 'grid', gridTemplateColumns: '56px 1fr', alignItems: 'center', gap: '10px' },
  influenceShare: { color: '#0D1B3E', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '15px', fontWeight: 800 },
  influenceTrack: { height: '7px', overflow: 'hidden', backgroundColor: '#E3E9F2', borderRadius: '4px' },
  influenceFill: { display: 'block', height: '100%', backgroundColor: '#0095DA', borderRadius: '4px' },
  influenceMetrics: { color: '#3D4F6F', fontSize: '11px', lineHeight: '1.55' },
  influenceDetailDisclosure: { display: 'grid', gridTemplateRows: '0fr', opacity: 0, transform: 'translateY(-6px)', visibility: 'hidden', transitionProperty: 'grid-template-rows, opacity, transform, visibility', transitionDuration: '220ms, 160ms, 220ms, 0s', transitionTimingFunction: 'cubic-bezier(0.16, 1, 0.3, 1), ease-out, cubic-bezier(0.16, 1, 0.3, 1), linear', transitionDelay: '0s, 0s, 0s, 220ms', '@media (prefers-reduced-motion: reduce)': { transform: 'none', transitionDuration: '0s' } },
  influenceDetailDisclosureOpen: { gridTemplateRows: '1fr', opacity: 1, transform: 'translateY(0)', visibility: 'visible', transitionDelay: '0s' },
  influenceDetailClip: { minHeight: 0, overflow: 'hidden' },
  influenceDetail: { display: 'grid', gridTemplateColumns: 'minmax(220px, 1.1fr) minmax(0, 2fr)', gap: '28px', padding: '18px 64px 20px 43px', backgroundColor: '#F4F7FB', borderTop: '1px solid rgba(13, 27, 111, 0.06)', '@media (max-width: 760px)': { gridTemplateColumns: '1fr', padding: '18px 20px' } },
  influenceDescription: { color: '#3D4F6F', fontSize: '12px', lineHeight: '1.65' },
  influenceSection: { marginBottom: '14px' },
  severityGaugeList: { display: 'grid', maxWidth: '520px', gap: '10px', marginTop: '8px' },
  severityGauge: { display: 'grid', gridTemplateColumns: '84px 58px minmax(120px, 1fr) 64px', alignItems: 'center', gap: '10px', '@media (max-width: 520px)': { gridTemplateColumns: '84px 52px minmax(80px, 1fr) 56px', gap: '6px' } },
  severityGaugeValue: { color: '#0D1B3E', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '12px', fontWeight: 800 },
  severityGaugeCount: { color: '#60718D', fontSize: '10px', fontWeight: 600, textAlign: 'right', whiteSpace: 'nowrap' },
  severityCriticalFill: { backgroundColor: '#E2897A' },
  severityWarningFill: { backgroundColor: '#E8B968' },
  severityWatchFill: { backgroundColor: '#5FB99B' },
  influenceEmpty: { padding: '22px 20px', color: '#62738F', fontSize: '12px' },
  table: { overflow: 'hidden', backgroundColor: '#FFFFFF', borderRadius: '12px', boxShadow: '0 4px 16px rgba(13, 27, 111, 0.07)' },
  tableToolbar: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', marginBottom: '12px' },
  tableFilterSummary: { color: '#62738F', fontSize: '11px', fontWeight: 600 },
  tableFilters: { display: 'grid', gridTemplateColumns: '38px repeat(3, 178px)', alignItems: 'center', gap: '8px', '@media (max-width: 520px)': { width: '100%', gridTemplateColumns: '38px minmax(0, 1fr)' } },
  tableFilter: { boxSizing: 'border-box', width: '178px', minWidth: '178px', height: '38px', justifyContent: 'space-between', color: '#0D1B3E', backgroundColor: '#FFFFFF', border: '1px solid #DFE5EE', borderRadius: '12px', boxShadow: '0 2px 6px rgba(13, 27, 62, 0.06)', fontFamily: 'DM Sans, sans-serif', fontSize: '12px', fontWeight: 400, ':hover': { color: '#0D1B3E', backgroundColor: '#FFFFFF', border: '1px solid #D3DAE6' }, ':active': { color: '#0D1B3E', backgroundColor: '#F8FAFD', border: '1px solid #C8D2E1' }, ':focus-visible': { outline: '2px solid #0095DA', outlineOffset: '2px' }, '@media (max-width: 520px)': { width: '100%', minWidth: 0, gridColumn: '2' } },
  clearFiltersSlot: { width: '38px', height: '38px', display: 'grid', placeItems: 'center', gridColumn: '1', gridRow: '1' },
  clearFilters: { width: '38px', minWidth: '38px', height: '38px', padding: 0, color: '#0058A4', backgroundColor: '#FFFFFF', border: '1px solid #DFE5EE', borderRadius: '50%', boxShadow: '0 2px 6px rgba(13, 27, 62, 0.06)', ':hover': { color: '#0058A4', backgroundColor: '#FFFFFF', border: '1px solid #D3DAE6' }, ':active': { color: '#0058A4', backgroundColor: '#F8FAFD', border: '1px solid #C8D2E1' } },
  tableEmpty: { padding: '28px 20px', color: '#62738F', fontSize: '12px', textAlign: 'center' },
  severityAccordion: { display: 'grid' },
  severityAccordionItem: { borderBottom: '1px solid rgba(13, 27, 111, 0.06)' },
  severityAccordionHeader: { fontFamily: 'Bricolage Grotesque, sans-serif' },
  severityAccordionHeaderButton: { padding: '13px 20px', color: '#0D1B3E', backgroundColor: '#F8FAFD', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '11px', fontWeight: 800, letterSpacing: '0.5px', textTransform: 'uppercase' },
  severityAccordionCount: { marginLeft: '8px', padding: '2px 8px', color: '#62738F', backgroundColor: '#EAEEF5', borderRadius: '10px', fontSize: '10px', fontWeight: 700, letterSpacing: 0, textTransform: 'none' },
  severityAccordionPanel: { display: 'grid', padding: 0, margin: 0 },
  noiseSection: { marginTop: '14px' },
  noiseTitleRow: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '10px' },
  noiseTitle: { color: '#0D1B3E', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '14px', fontWeight: 700 },
  noiseSummary: { color: '#62738F', fontFamily: 'DM Sans, sans-serif', fontSize: '11px', lineHeight: '16px' },
  noiseHeader: { display: 'grid', gridTemplateColumns: '100px minmax(190px, 1.1fr) minmax(160px, 1fr) 130px minmax(210px, 1.2fr)', gap: '16px', padding: '13px 20px', color: '#8B9BB5', backgroundColor: '#F8FAFD', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '9px', fontWeight: 700, letterSpacing: '0.7px', textTransform: 'uppercase', '@media (max-width: 900px)': { display: 'none' } },
  noiseRow: { display: 'grid', gridTemplateColumns: '100px minmax(190px, 1.1fr) minmax(160px, 1fr) 130px minmax(210px, 1.2fr)', gap: '16px', alignItems: 'center', padding: '18px 20px', color: '#0D1B3E', backgroundColor: '#FFFFFF', borderBottom: '1px solid rgba(13, 27, 111, 0.06)', fontFamily: 'DM Sans, sans-serif', '@media (max-width: 900px)': { gridTemplateColumns: '1fr', gap: '7px' } },
  noiseRank: { display: 'inline-flex', alignItems: 'center', minHeight: '24px', padding: '0 9px', color: '#62738F', backgroundColor: '#F1F4F9', border: '1px solid #E1E7F0', borderRadius: '6px', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '10px', fontWeight: 800, letterSpacing: '0.5px', textTransform: 'uppercase' },
  noiseEmpty: { padding: '28px 20px', color: '#62738F', fontSize: '12px', textAlign: 'center' },
  tableHeader: { display: 'grid', gridTemplateColumns: '100px minmax(190px, 1.1fr) minmax(160px, 1fr) 130px minmax(210px, 1.2fr)', gap: '16px', padding: '13px 20px', color: '#8B9BB5', backgroundColor: '#F8FAFD', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '9px', fontWeight: 700, letterSpacing: '0.7px', textTransform: 'uppercase', '@media (max-width: 900px)': { display: 'none' } },
  driverHeader: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px' },
  driverLegend: { display: 'inline-flex', alignItems: 'center', gap: '4px', letterSpacing: 0, textTransform: 'none' },
  legendTag: { padding: '1px 6px', borderRadius: '10px', fontFamily: 'DM Sans, sans-serif', fontSize: '8px', fontWeight: 700, lineHeight: '14px' },
  mpgLegendTag: { color: '#0058A4', backgroundColor: '#EBF5FF', border: '1px solid rgba(0, 149, 218, 0.12)' },
  skuLegendTag: { color: '#6750A4', backgroundColor: '#F1EEFA', border: '1px solid #DED7F2' },
  anomalyRow: { width: '100%', display: 'grid', gridTemplateColumns: '100px minmax(190px, 1.1fr) minmax(160px, 1fr) 130px minmax(210px, 1.2fr)', gap: '16px', alignItems: 'center', padding: '18px 20px', color: '#0D1B3E', backgroundColor: '#FFFFFF', border: 'none', borderBottom: '1px solid rgba(13, 27, 111, 0.06)', cursor: 'pointer', textAlign: 'left', fontFamily: 'DM Sans, sans-serif', '@media (max-width: 900px)': { gridTemplateColumns: '1fr', gap: '7px' } },
  tableSkeletonRow: { display: 'grid', gridTemplateColumns: '100px minmax(190px, 1.1fr) minmax(160px, 1fr) 130px minmax(210px, 1.2fr)', gap: '16px', alignItems: 'center', minHeight: '74px', padding: '0 20px', borderBottom: '1px solid rgba(13, 27, 111, 0.06)', '@media (max-width: 900px)': { gridTemplateColumns: '1fr', gap: '7px', padding: '16px 20px' } },
  tableSkeletonPrimary: { display: 'block', width: '72%' },
  tableSkeletonDetail: { display: 'block', width: '94%' },
  tableSkeletonTags: { display: 'block', width: '84%' },
  tableSkeletonImpact: { display: 'block', width: '68%' },
  placeholderLabel: { color: '#8B9BB5', fontSize: '11px', fontWeight: 600 },
  detailLabelRow: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' },
  narrativeCopyButton: { width: '20px', minWidth: '20px', height: '20px', padding: 0, color: '#0058A4', opacity: 0, ':hover': { color: '#0058A4' }, '@media (hover: none)': { opacity: 1 }, ':focus-visible': { opacity: 1 } },
  detailLabelRowHover: { ':hover .narrative-copy-button': { opacity: 1 } },
  severityBanner: { display: 'inline-flex', alignItems: 'center', minHeight: '24px', padding: '0 9px', borderRadius: '6px', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '10px', fontWeight: 800, letterSpacing: '0.5px', textTransform: 'uppercase', boxShadow: '0 1px 3px rgba(13, 27, 111, 0.08)' },
  criticalBanner: { color: '#8B3223', backgroundColor: '#F8D9D3' },
  warningBanner: { color: '#7A4B0E', backgroundColor: '#F6E3C2' },
  watchBanner: { color: '#146650', backgroundColor: '#D3EDE1' },
  deviationMetric: { display: 'grid', gap: '3px' },
  deviationValue: { display: 'inline-flex', alignItems: 'center', gap: '5px', whiteSpace: 'nowrap', color: '#0D1B3E', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '14px', fontWeight: 800 },
  deviationTriangle: { width: 0, height: 0, flexShrink: 0, borderLeft: '4px solid transparent', borderRight: '4px solid transparent' },
  deviationTriangleUp: { borderBottom: '6px solid currentColor' },
  deviationTriangleDown: { borderTop: '6px solid currentColor' },
  favorableDeviation: { color: '#087C66' },
  deviationAmount: { color: '#62738F', fontFamily: 'DM Sans, sans-serif', fontSize: '11px', fontWeight: 600, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' },
  mappingDeviationList: { display: 'grid', gap: '8px' },
  mappingDeviationItem: { display: 'grid', gap: '2px' },
  mappingDeviationHeader: { display: 'grid', gridTemplateColumns: '82px auto', alignItems: 'center', columnGap: '12px' },
  mappingDeviationCode: { justifySelf: 'start', color: '#0058A4', fontSize: '9px', fontWeight: 800 },
  rowTitle: { color: '#0D1B3E', fontSize: '13px', fontWeight: 700 },
  rowDescription: { display: 'block', marginTop: '3px', color: '#8B9BB5', fontSize: '11px' },
  tagRow: { display: 'flex', flexWrap: 'wrap', gap: '6px' },
  tag: { padding: '3px 9px', color: '#0058A4', backgroundColor: '#EBF5FF', border: '1px solid rgba(0, 149, 218, 0.12)', borderRadius: '20px', fontSize: '10px', fontWeight: 700 },
  skuTag: { color: '#6750A4', backgroundColor: '#F1EEFA', border: '1px solid #DED7F2' },
  tagCode: { marginLeft: '4px', opacity: 0.7, fontWeight: 600 },
  driverGroup: { display: 'grid', gap: '6px' },
  driverDisclosure: { display: 'inline-flex', alignItems: 'center', gap: '3px', padding: '3px 9px 3px 7px', color: '#62738F', backgroundColor: '#F1F4F9', border: '1px solid #E1E7F0', borderRadius: '20px', fontSize: '10px', fontWeight: 700, cursor: 'pointer', ':hover': { color: '#3D4F6F', backgroundColor: '#E8ECF3' } },
  driverDisclosureIcon: { width: '11px', height: '11px' },
  driverChildren: { paddingLeft: '14px', borderLeft: '2px solid #E1E7F0' },
  detail: {
    padding: '20px 24px 22px',
    backgroundColor: '#F4F7FB',
    transformOrigin: 'top',
    animationName: {
      from: { opacity: 0, transform: 'translateY(-8px)', clipPath: 'inset(0 0 100% 0)' },
      to: { opacity: 1, transform: 'translateY(0)', clipPath: 'inset(0)' },
    },
    animationDuration: '220ms',
    animationTimingFunction: 'cubic-bezier(0.16, 1, 0.3, 1)',
    '@media (prefers-reduced-motion: reduce)': { animationName: 'none' },
  },
  keyFiguresHeader: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', marginBottom: '14px' },
  keyFiguresLabel: { display: 'block', color: '#8B9BB5', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '10px', fontWeight: 800, letterSpacing: '0.6px', textTransform: 'uppercase' },
  keyFiguresPeriodPill: { padding: '3px 10px', color: '#0058A4', backgroundColor: '#EBF5FF', border: '1px solid rgba(0, 149, 218, 0.12)', borderRadius: '20px', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '9px', fontWeight: 800, letterSpacing: '0.4px', textTransform: 'uppercase' },
  keyFigures: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '18px', paddingBottom: '18px', borderBottom: '1px solid rgba(13, 27, 111, 0.1)', '@media (max-width: 760px)': { gridTemplateColumns: '1fr' } },
  keyFiguresQuad: { gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', '@media (max-width: 760px)': { gridTemplateColumns: '1fr' } },
  keyFiguresSingle: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', paddingBottom: '18px', borderBottom: '1px solid rgba(13, 27, 111, 0.1)' },
  mappingKeyFigures: { display: 'grid', gap: '18px' },
  mappingKeyFigureHeading: { display: 'flex', alignItems: 'baseline', gap: '7px', marginBottom: '10px', color: '#0D1B3E', fontSize: '12px', fontWeight: 700 },
  mappingKeyFigureCode: { color: '#62738F', fontSize: '9px', fontWeight: 700 },
  keyFigureValue: { color: '#0D1B3E', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '19px', fontWeight: 800 },
  varianceFigureValue: { color: '#C7372F' },
  percentFigureValue: { display: 'flex', alignItems: 'center', gap: '7px' },
  detailGrid: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '18px', paddingTop: '18px', '@media (max-width: 760px)': { gridTemplateColumns: '1fr' } },
  detailGridSingle: { gridTemplateColumns: 'minmax(0, 1fr)' },
  detailLabel: { color: '#8B9BB5', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '9px', fontWeight: 700, letterSpacing: '0.6px', textTransform: 'uppercase' },
  detailText: { marginTop: '7px', color: '#3D4F6F', fontSize: '12px', lineHeight: '1.65' },
  lineageToggle: { width: '100%', minHeight: '42px', justifyContent: 'flex-start', marginTop: '20px', color: '#0058A4', backgroundColor: '#E4EBF5', border: '1px solid rgba(13, 27, 111, 0.14)', borderRadius: '9px', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '10px', fontWeight: 800, letterSpacing: '0.5px', textTransform: 'uppercase', ':hover': { color: '#0058A4', backgroundColor: '#D9E7F5', border: '1px solid rgba(13, 27, 111, 0.24)' }, ':active': { color: '#0058A4', backgroundColor: '#D1E1F1', border: '1px solid rgba(13, 27, 111, 0.3)' } },
  lineageToggleExpanded: { borderBottom: '0', borderRadius: '9px 9px 0 0' },
  lineageCount: { marginLeft: 'auto', padding: '3px 8px', color: '#0058A4', backgroundColor: '#D1EAFB', borderRadius: '12px', fontSize: '9px', fontWeight: 800, letterSpacing: 0, textTransform: 'none' },
  lineageChevron: { width: '14px', height: '14px', marginLeft: '4px' },
  lineage: { overflow: 'hidden', backgroundColor: '#EEF1F6', border: '1px solid rgba(13, 27, 111, 0.14)', borderTop: '0', borderRadius: '0 0 9px 9px' },
  lineageBody: { display: 'grid', gap: '17px', padding: '16px 18px 18px' },
  lineageDivider: { height: '1px', margin: 0, border: 'none', backgroundColor: 'rgba(13, 27, 111, 0.12)' },
  lineageGroup: { display: 'grid', gap: '7px' },
  lineageLabel: { display: 'block', color: '#8B9BB5', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '9px', fontWeight: 700, letterSpacing: '0.6px', textTransform: 'uppercase' },
  lineageText: { color: '#3D4F6F', fontSize: '12px', lineHeight: '1.6' },
  reasoning: { padding: '12px 14px', backgroundImage: 'linear-gradient(135deg, rgba(0, 149, 218, 0.06) 0%, rgba(13, 27, 111, 0.04) 100%)', borderLeft: '3px solid #0095DA', borderRadius: '0 8px 8px 0' },
  reasoningHeader: { display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px' },
  reasoningIcon: { width: '13px', height: '13px', color: '#0095DA' },
  reasoningLabel: { color: '#0058A4', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '9px', fontWeight: 700, letterSpacing: '0.6px', textTransform: 'uppercase' },
  reasoningText: { color: '#3D4F6F', fontSize: '11.5px', lineHeight: '1.65', '& strong': { color: '#0D1B3E', fontWeight: 600 } },
  narrativeSteps: { margin: '14px 0 0', padding: '0 0 0 18px', display: 'grid', gap: '9px' },
  narrativeStep: { color: '#3D4F6F', fontSize: '12px', lineHeight: '1.6' },
  queryInfo: { display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: '8px', rowGap: '5px', padding: '12px 14px', color: '#3D4F6F', backgroundColor: '#E3EAF4', border: '1px solid rgba(13, 27, 111, 0.1)', borderRadius: '7px' },
  queryInfoIcon: { gridRow: 'span 2', width: '15px', height: '15px', color: '#0058A4' },
  queryCode: { color: '#0058A4', fontFamily: 'Consolas, monospace', fontSize: '11px', overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' },
  queryMetadata: { gridColumn: '2', color: '#62738F', fontFamily: 'Consolas, monospace', fontSize: '10px', overflowWrap: 'anywhere' },
  lineageFlow: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' },
  lineageFlowNode: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: '108px', padding: '8px 10px', color: '#0D1B3E', backgroundColor: '#FFFFFF', border: '1px solid rgba(13, 27, 111, 0.14)', borderRadius: '8px' },
  lineageFlowNodeTerminal: { backgroundColor: '#0D1B6F', border: '1px solid #0D1B6F' },
  lineageFlowNodeLabel: { color: '#8B9BB5', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '8px', fontWeight: 700, letterSpacing: '0.5px', textTransform: 'uppercase' },
  lineageFlowNodeLabelTerminal: { color: '#9FB3E8' },
  lineageFlowNodeValue: { color: '#0D1B3E', fontSize: '11px', fontWeight: 700, overflowWrap: 'anywhere' },
  lineageFlowNodeValueTerminal: { color: '#FFFFFF' },
  lineageFlowArrow: { flex: '0 0 auto', width: '13px', height: '13px', color: '#8B9BB5' },
  chatFab: { position: 'fixed', right: '28px', bottom: '28px', zIndex: 2, width: '58px', height: '58px', minWidth: '58px', color: '#FFFFFF', backgroundColor: '#0D1B6F', backgroundImage: 'linear-gradient(135deg, #0058A4, #0D1B6F)', borderRadius: '50%', boxShadow: '0 6px 24px rgba(13, 27, 111, 0.35)', '@media (max-width: 600px)': { right: '20px', bottom: '20px' } },
  chatIcon: { width: '24px', height: '24px' },
  chatDialogSurface: { boxSizing: 'border-box', alignSelf: 'flex-start', position: 'sticky', top: '60px', height: 'calc(100vh - 60px)', width: 'min(640px, 100vw)', maxWidth: 'none', flexShrink: 0, display: 'flex', flexDirection: 'column', alignItems: 'stretch', padding: 0, overflow: 'hidden', backgroundColor: '#FFFFFF', boxShadow: '-8px 0 28px rgba(13, 27, 111, 0.14)', borderLeft: '1px solid rgba(13, 27, 111, 0.08)', '@media (max-width: 600px)': { position: 'fixed', top: 0, right: 0, zIndex: 3, width: '100vw', height: '100vh' } },
  chatDialogSurfaceOverlay: { position: 'fixed', top: '60px', right: 0, bottom: 0, zIndex: 4, height: 'calc(100vh - 60px)', boxShadow: '-16px 0 44px rgba(13, 27, 111, 0.28)', borderLeft: '1px solid rgba(13, 27, 111, 0.12)', transition: 'width 240ms cubic-bezier(0.16, 1, 0.3, 1)', '@media (max-width: 600px)': { top: 0, width: '100vw', height: '100vh' } },
  chatDialogSurfaceMaximized: { width: 'min(1440px, 96vw)' },
  chatMaximizedBackdrop: { position: 'fixed', top: '60px', left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(13, 27, 62, 0.3)', zIndex: 3, backdropFilter: 'blur(1px)', transition: 'opacity 240ms ease-out', '@media (max-width: 600px)': { display: 'none' } },
  chatDockSpacer: { boxSizing: 'border-box', flexShrink: 0, alignSelf: 'stretch', '@media (max-width: 600px)': { display: 'none' } },
  resizeHandle: { position: 'absolute', top: 0, left: 0, bottom: 0, width: '10px', cursor: 'col-resize', zIndex: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent', border: 'none', padding: 0, touchAction: 'none', userSelect: 'none', outline: 'none', '::before': { content: '""', width: '3px', height: '36px', borderRadius: '2px', backgroundColor: 'rgba(13, 27, 111, 0.15)', transition: 'background-color 160ms ease, height 160ms ease, width 160ms ease' }, ':hover::before': { backgroundColor: '#0095DA', height: '52px', width: '4px' }, ':focus-visible::before': { backgroundColor: '#0095DA', height: '52px', width: '4px', boxShadow: '0 0 0 2px rgba(0, 149, 218, 0.4)' }, '@media (max-width: 600px)': { display: 'none' } },
  resizeHandleDragging: { '::before': { backgroundColor: '#0095DA', height: '60px', width: '4px', boxShadow: '0 0 0 3px rgba(0, 149, 218, 0.3)' } },
  chatDialogHeader: { alignSelf: 'stretch', boxSizing: 'border-box', minHeight: '70px', display: 'flex', alignItems: 'center', gap: '12px', padding: '16px 22px', color: '#FFFFFF', backgroundColor: '#0D1B6F', backgroundImage: 'linear-gradient(135deg, #0D1B6F 0%, #0A1455 50%, #081040 100%)' },
  chatHeaderTitle: { color: '#FFFFFF', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '16px', fontWeight: 700 },
  chatHeaderContext: { display: 'block', marginTop: '2px', color: 'rgba(255, 255, 255, 0.64)', fontSize: '11px' },
  chatHeaderActions: { marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '6px' },
  chatClose: { width: '32px', minWidth: '32px', height: '32px', padding: 0, color: '#FFFFFF', backgroundColor: 'rgba(255, 255, 255, 0.09)', border: '1px solid rgba(255, 255, 255, 0.1)', borderRadius: '8px', ':hover': { color: '#FFFFFF', backgroundColor: 'rgba(255, 255, 255, 0.18)' }, ':active': { color: '#FFFFFF', backgroundColor: 'rgba(255, 255, 255, 0.24)' } },
  chatDialogBody: { alignSelf: 'stretch', boxSizing: 'border-box', display: 'flex', flex: 1, flexDirection: 'column', minHeight: 0, padding: 0, overflow: 'hidden' },
  chatMessages: { boxSizing: 'border-box', display: 'grid', flex: 1, alignContent: 'start', gap: '18px', minHeight: 0, overflowY: 'auto', padding: '24px 24px 12px', '@media (max-width: 600px)': { padding: '18px 20px 10px' } },
  chatTurn: { display: 'grid', gap: '8px' },
  chatPreviewNote: { padding: '12px 14px', color: '#3D4F6F', backgroundColor: '#F4F7FB', borderLeft: '3px solid #0095DA', borderRadius: '8px', fontSize: '12px', lineHeight: '1.55' },
  chatUserMessage: { width: 'fit-content', maxWidth: '78%', justifySelf: 'end', padding: '11px 14px', color: '#FFFFFF', backgroundColor: '#0D1B6F', backgroundImage: 'linear-gradient(135deg, #0058A4, #0D1B6F)', borderRadius: '15px 15px 3px 15px', fontSize: '13px' },
  chatLoading: { display: 'flex', alignItems: 'center', gap: '10px', minHeight: '78px', padding: '16px', backgroundColor: '#F8FAFD', border: '1px solid rgba(13, 27, 111, 0.1)', borderRadius: '12px' },
  chatActivity: { display: 'grid', gap: '7px', minHeight: '78px', padding: '16px', backgroundColor: '#F8FAFD', border: '1px solid rgba(13, 27, 111, 0.1)', borderRadius: '12px' },
  chatActivityCurrent: { display: 'flex', alignItems: 'center', gap: '10px', minHeight: '18px', color: '#0D1B3E', fontSize: '12px', fontWeight: 700 },
  chatActivityCurrentMessage: {
    position: 'relative',
    display: 'inline-block',
    color: '#0058A4',
    animationName: {
      from: { opacity: 0, transform: 'translateY(8px)' },
      to: { opacity: 1, transform: 'translateY(0)' },
    },
    animationDuration: '260ms',
    animationTimingFunction: 'cubic-bezier(0.16, 1, 0.3, 1)',
    '::after': {
      position: 'absolute',
      inset: 0,
      content: 'attr(data-stage)',
      color: 'transparent',
      backgroundImage: 'linear-gradient(100deg, #0058A4 0%, #0058A4 35%, #5BC9F5 45%, #E0F4FF 50%, #5BC9F5 55%, #0058A4 65%, #0058A4 100%)',
      backgroundPosition: '170% 50%',
      backgroundRepeat: 'no-repeat',
      backgroundSize: '260% 100%',
      backgroundClip: 'text',
      WebkitBackgroundClip: 'text',
      WebkitTextFillColor: 'transparent',
      animationName: {
        from: { backgroundPosition: '170% 50%' },
        to: { backgroundPosition: '-120% 50%' },
      },
      animationDuration: '1.45s',
      animationTimingFunction: 'linear',
      animationIterationCount: 'infinite',
    },
    '@media (prefers-reduced-motion: reduce)': {
      animationName: 'none',
      '::after': { animationName: 'none' },
    },
  },
  chatActivityThinking: {
    position: 'relative',
    height: '56px',
    overflow: 'hidden',
    maskImage: 'linear-gradient(to bottom, transparent 0%, black 55%, black 100%)',
    WebkitMaskImage: 'linear-gradient(to bottom, transparent 0%, black 55%, black 100%)',
  },
  chatActivityThinkingText: {
    position: 'absolute',
    insetInline: 0,
    bottom: 0,
    margin: 0,
    color: '#8B9BB5',
    fontSize: '11px',
    lineHeight: '1.5',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  },
  chatActivityHistory: { display: 'grid', gap: '4px' },
  chatActivityThinkingLog: { margin: 0 },
  chatActivityThinkingLogHeader: { fontSize: '11px' },
  chatActivityThinkingLogHeaderButton: {
    minHeight: 'unset',
    padding: 0,
    columnGap: '4px',
    color: '#546984',
    fontSize: '11px',
    lineHeight: '1.35',
    fontWeight: 400,
    '& svg': { width: '10px', height: '10px' },
  },
  chatActivityThinkingLogPanel: { padding: '0 0 6px 14px', margin: 0 },
  chatActivityThinkingLogText: {
    margin: 0,
    color: '#546984',
    fontSize: '11px',
    lineHeight: '1.5',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  },
  chatActivityCompleted: {
    color: '#546984',
    fontSize: '11px',
    lineHeight: '1.35',
    animationName: {
      from: { opacity: 0, transform: 'translateY(-6px)' },
      to: { opacity: 1, transform: 'translateY(0)' },
    },
    animationDuration: '260ms',
    animationTimingFunction: 'cubic-bezier(0.16, 1, 0.3, 1)',
    '@media (prefers-reduced-motion: reduce)': { animationName: 'none' },
  },
  chatActivityCurrentStep: { color: '#0058A4', backgroundColor: '#D9ECFA', fontWeight: 700 },
  chatAnswer: { padding: '20px', backgroundColor: '#FFFFFF', border: '1px solid rgba(13, 27, 111, 0.1)', borderRadius: '14px', boxShadow: '0 2px 7px rgba(13, 27, 111, 0.04)' },
  chatAnswerHeading: { display: 'flex', alignItems: 'center', gap: '10px', color: '#0D1B3E', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '13px', fontWeight: 700 },
  chatAnswerDot: { width: '8px', height: '8px', backgroundColor: '#0095DA', borderRadius: '50%', boxShadow: '0 0 0 4px rgba(0, 149, 218, 0.12)' },
  chatAnswerText: { marginTop: '12px', color: '#0D1B6F', fontSize: '13px', lineHeight: '1.6' },
  chatChipRow: { display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '16px' },
  chatChip: { padding: '3px 9px', color: '#0058A4', backgroundColor: '#EBF5FF', border: '1px solid rgba(0, 149, 218, 0.15)', borderRadius: '20px', fontSize: '10px', fontWeight: 700 },
  resultBlock: { marginTop: '16px', overflow: 'hidden', border: '1px solid rgba(13, 27, 111, 0.1)', borderRadius: '10px' },
  resultBlockTitle: { display: 'flex', justifyContent: 'space-between', padding: '10px 12px', color: '#3D4F6F', backgroundColor: '#F8FAFD', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '10px', fontWeight: 700, letterSpacing: '0.6px', textTransform: 'uppercase' },
  chatTable: { width: '100%' },
  chatTableHeader: { color: '#8B9BB5', backgroundColor: '#F8FAFD', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '9px', fontWeight: 700, letterSpacing: '0.5px', textTransform: 'uppercase' },
  chatVarianceCell: { color: '#087C66', fontWeight: 700 },
  evidenceToggle: { width: '100%', justifyContent: 'flex-start', marginTop: '10px', color: '#0058A4', backgroundColor: '#EEF1F6', border: '1px solid rgba(13, 27, 111, 0.1)', borderRadius: '9px', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '11px', fontWeight: 700, textTransform: 'uppercase' },
  evidenceToggleExpanded: { borderRadius: '9px 9px 0 0' },
  evidencePanel: { display: 'grid', gap: '12px', padding: '13px', backgroundColor: '#EEF1F6', border: '1px solid rgba(13, 27, 111, 0.1)', borderTop: '0', borderRadius: '0 0 9px 9px' },
  evidenceLabel: { display: 'block', marginBottom: '5px', color: '#8B9BB5', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '9px', fontWeight: 700, letterSpacing: '0.6px', textTransform: 'uppercase' },
  evidenceText: { color: '#3D4F6F', fontSize: '11px', lineHeight: '1.55' },
  feedbackRow: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginTop: '16px' },
  feedbackPrompt: { color: '#3D4F6F', fontSize: '11px' },
  feedbackButton: { display: 'inline-grid', width: '30px', height: '30px', placeItems: 'center', padding: 0, color: '#0D1B3E', backgroundColor: '#FFFFFF', border: '1px solid rgba(13, 27, 111, 0.1)', borderRadius: '7px', cursor: 'pointer' },
  feedbackIcon: { width: '18px', height: '18px' },
  helpfulFeedback: { color: '#087C66' },
  notHelpfulFeedback: { color: '#AA6000' },
  selectedHelpfulFeedback: { color: '#FFFFFF', backgroundColor: '#087C66', border: '1px solid #087C66' },
  selectedNotHelpfulFeedback: { color: '#FFFFFF', backgroundColor: '#AA6000', border: '1px solid #AA6000' },
  feedbackReason: { minWidth: '130px', minHeight: '30px', backgroundColor: '#FFFFFF', borderRadius: '7px', fontSize: '11px' },
  feedbackSubmit: { width: '30px', minWidth: '30px', height: '30px', padding: 0, borderRadius: '7px' },
  feedbackAcknowledgement: { width: '100%', color: '#087C66', fontSize: '11px' },
  feedbackError: { width: '100%', color: '#A4262C', fontSize: '11px' },
  chatComposer: { boxSizing: 'border-box', display: 'grid', gridTemplateColumns: '1fr auto', flexShrink: 0, gap: '10px', alignItems: 'center', padding: '16px 20px', backgroundColor: '#F8FAFD', borderTop: '1px solid rgba(13, 27, 111, 0.1)', '@media (max-width: 520px)': { gridTemplateColumns: '1fr', padding: '12px 16px' } },
  chatQuestionField: { minWidth: 0, '& .fui-Textarea': { backgroundColor: '#FFFFFF', border: '1px solid #C9D3E2', borderRadius: '9px', boxShadow: 'none' }, '& .fui-Textarea::after': { display: 'none' }, '& .fui-Textarea:focus-within': { border: '1px solid #0058A4', boxShadow: '0 0 0 2px rgba(0, 88, 164, 0.14)' } },
  chatQuestionLabel: { position: 'absolute', width: '1px', height: '1px', padding: 0, margin: '-1px', overflow: 'hidden', clip: 'rect(0, 0, 0, 0)', whiteSpace: 'nowrap', border: 0 },
  chatInput: { width: '100%', minHeight: '64px', resize: 'none', backgroundColor: 'transparent', borderRadius: '9px' },
  chatSend: { width: '64px', minWidth: '64px', height: '64px', padding: 0, borderRadius: '9px' },
});

interface GeographyPickerProps {
  value: Geography;
  onChange: (value: Geography) => void;
  allowedMarkets: string[];
  styles: ReturnType<typeof useStyles>;
}

function GeographyPicker({ value, onChange, allowedMarkets, styles }: GeographyPickerProps): ReactElement {
  const [isOpen, setIsOpen] = useState(false);
  const [activeGroup, setActiveGroup] = useState<GeographyGroup | null>(() => geographyGroupForValue(value));
  const activeMarket = activeGroup && geographyMarkets[activeGroup].includes(value) ? value : null;
  const visibleGroups = (Object.keys(geographyMarkets) as GeographyGroup[])
    .filter((group) => permittedMarkets(group, allowedMarkets).length > 0);
  const activeGroupMarkets = activeGroup ? permittedMarkets(activeGroup, allowedMarkets) : [];

  function selectGeography(nextValue: Geography): void {
    onChange(nextValue);
    setIsOpen(false);
  }

  return (
    <Popover
      open={isOpen}
      onOpenChange={(_, data) => {
        setIsOpen(data.open);
        if (data.open) {
          setActiveGroup(geographyGroupForValue(value));
        }
      }}
      positioning="below-end"
      trapFocus
    >
      <PopoverTrigger disableButtonEnhancement>
        <Button
          aria-label={`Geography: ${value}`}
          className={styles.geographyTrigger}
          iconPosition="after"
          icon={<ChevronDownRegular />}
        >
          {value}
        </Button>
      </PopoverTrigger>
      <PopoverSurface className={styles.geographyPopover} aria-label="Choose geography">
        <Breadcrumb className={styles.geographyBreadcrumbs} aria-label="Geography hierarchy">
          <BreadcrumbItem>
            <BreadcrumbButton className={styles.geographyBreadcrumbButton} onClick={() => setActiveGroup(null)}>Global</BreadcrumbButton>
          </BreadcrumbItem>
          {activeGroup ? <>
            <BreadcrumbDivider />
            <BreadcrumbItem>
              <BreadcrumbButton className={styles.geographyBreadcrumbButton} current={!activeMarket}>{activeGroup}</BreadcrumbButton>
            </BreadcrumbItem>
            {activeMarket ? <>
              <BreadcrumbDivider />
              <BreadcrumbItem>
                <BreadcrumbButton className={styles.geographyBreadcrumbButton} current>{activeMarket}</BreadcrumbButton>
              </BreadcrumbItem>
            </> : null}
          </> : null}
        </Breadcrumb>
        <div className={styles.geographyList}>
          {activeGroup ? <>
            {isClusterSelectable(activeGroup, allowedMarkets) ? <GeographyOption value={`${activeGroup} cluster`} detail="All markets in this cluster" selectedValue={value} onSelect={selectGeography} styles={styles} /> : null}
            {activeGroupMarkets.map((market) => (
              <GeographyOption key={market} value={market} detail={`${activeGroup} market`} selectedValue={value} onSelect={selectGeography} styles={styles} />
            ))}
          </> : <>
            {isGlobalPermitted(allowedMarkets) ? <GeographyOption value="Global" detail="All reporting geographies" selectedValue={value} onSelect={selectGeography} styles={styles} /> : null}
            {visibleGroups.map((group) => {
              const marketCount = permittedMarkets(group, allowedMarkets).length;
              return (
                <Button key={group} appearance="subtle" className={styles.geographyOption} onClick={() => setActiveGroup(group)} aria-label={`Explore ${group}`}>
                  <span className={styles.geographyOptionLabel}><span>{group}</span><span className={styles.geographyOptionMeta}>{marketCount} {marketCount === 1 ? 'market' : 'markets'}</span></span>
                  <ChevronRightRegular className={styles.geographyOptionIcon} aria-hidden="true" />
                </Button>
              );
            })}
          </>}
        </div>
      </PopoverSurface>
    </Popover>
  );
}

interface GeographyOptionProps {
  value: Geography;
  detail: string;
  selectedValue: Geography;
  onSelect: (value: Geography) => void;
  styles: ReturnType<typeof useStyles>;
}

function GeographyOption({ value, detail, selectedValue, onSelect, styles }: GeographyOptionProps): ReactElement {
  const isSelected = value === selectedValue;
  return (
    <Button
      appearance="subtle"
      className={mergeClasses(styles.geographyOption, isSelected && styles.geographyOptionSelected)}
      onClick={() => onSelect(value)}
      aria-current={isSelected ? 'true' : undefined}
    >
      <span className={styles.geographyOptionLabel}><span>{value}</span><span className={styles.geographyOptionMeta}>{detail}</span></span>
      {isSelected ? <CheckmarkRegular className={styles.geographyOptionIcon} aria-hidden="true" /> : null}
    </Button>
  );
}

function geographyGroupForValue(value: Geography): GeographyGroup | null {
  if (value === 'Europe cluster' || value === 'France') {
    return 'Europe';
  }
  if (value === 'LATAM cluster' || geographyMarkets.LATAM.includes(value)) {
    return 'LATAM';
  }
  return null;
}

interface PeriodPickerProps {
  value: ReportingPeriod;
  onChange: (value: ReportingPeriod) => void;
  severityByPeriod: Partial<Record<ReportingPeriod, PeriodSeverity>>;
  styles: ReturnType<typeof useStyles>;
}

function PeriodPicker({ value, onChange, severityByPeriod, styles }: PeriodPickerProps): ReactElement {
  const [isOpen, setIsOpen] = useState(false);

  function selectPeriod(nextValue: ReportingPeriod): void {
    onChange(nextValue);
    setIsOpen(false);
  }

  return (
    <Popover open={isOpen} onOpenChange={(_, data) => setIsOpen(data.open)} positioning="below-end" trapFocus>
      <PopoverTrigger disableButtonEnhancement>
        <Button aria-label={`Reporting period: ${value} ${reportingYear}`} className={styles.periodTrigger} iconPosition="after" icon={<ChevronDownRegular />}>
          {value} {reportingYear}
        </Button>
      </PopoverTrigger>
      <PopoverSurface className={styles.periodPopover} aria-label="Choose reporting period">
        <div className={styles.periodYearHeader}>
          <Button appearance="subtle" className={styles.periodYearButton} icon={<ChevronLeftRegular />} aria-label="Previous reporting year unavailable" disabled />
          <span className={styles.periodYear}>{reportingYear}</span>
          <Button appearance="subtle" className={styles.periodYearButton} icon={<ChevronRightRegular />} aria-label="Next reporting year unavailable" disabled />
        </div>
        <div className={styles.periodGrid} role="group" aria-label={`Reporting periods for ${reportingYear}`}>
          {reportingPeriods.map((period) => {
            const isSelected = period === value;
            const severity = severityByPeriod[period];
            return <Button key={period} appearance="subtle" className={mergeClasses(styles.periodOption, isSelected && styles.periodOptionSelected)} aria-label={periodSeverityLabel(period, severity)} aria-current={isSelected ? 'true' : undefined} onClick={() => selectPeriod(period)}><span className={styles.periodOptionContent}><span className={styles.periodSeveritySlot}>{severity ? <span className={mergeClasses(styles.periodSeverityDot, periodSeverityClassName(severity, styles))} aria-hidden="true" /> : null}</span><span className={styles.periodOptionLabel}>{period}</span></span></Button>;
          })}
        </div>
      </PopoverSurface>
    </Popover>
  );
}

export function WorkspaceShell({ onSignOut, onReauthenticate, getAccessToken, identity }: WorkspaceShellProps): ReactElement {
  const styles = useStyles();
  const developerLiveReportEnabled = isDeveloperLiveReportEnabled();
  const developerServiceAccountEnabled = isDeveloperServiceAccountEnabled();
  const allowedMarkets = identity?.allowedMarkets ?? allGeographyMarkets;
  const [geography, setGeography] = useState<Geography>(() => broadestPermittedGeography(allowedMarkets));
  const [period, setPeriod] = useState<ReportingPeriod>('AP6');
  const basis: PeriodBasis = 'YTD';
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const [isLineageOpen, setIsLineageOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [submittedQuestion, setSubmittedQuestion] = useState('');
  const [chatHistory, setChatHistory] = useState<ChatTurn[]>([]);
  const [chatState, setChatState] = useState<ChatState>('initial');
  const [chatProgress, setChatProgress] = useState<AgentProgressEvent[]>([]);
  const [streamedAnswer, setStreamedAnswer] = useState('');
  const [agentAnswer, setAgentAnswer] = useState<ChatAgentAnswer | null>(null);
  const [feedbackRating, setFeedbackRating] = useState<FeedbackRating | null>(null);
  const [feedbackReason, setFeedbackReason] = useState<FeedbackReason | null>(null);
  const [feedbackState, setFeedbackState] = useState<FeedbackState>('idle');
  const [reportState, setReportState] = useState<ReportState>('initial');
  const [report, setReport] = useState<AnomalyReportResponse | null>(null);
  const [severityFilters, setSeverityFilters] = useState<SeverityFilter[]>([]);
  const [rootCauseFilters, setRootCauseFilters] = useState<string[]>([]);
  const [mpgFilters, setMpgFilters] = useState<string[]>([]);
  const [periodSeverityCache, setPeriodSeverityCache] = useState<Record<string, PeriodSeverity>>({});
  const [expandedReportRow, setExpandedReportRow] = useState<string | null>(null);
  const [expandedLineageRow, setExpandedLineageRow] = useState<string | null>(null);
  const [chatWidth, setChatWidth] = useState<number>(DEFAULT_CHAT_WIDTH);
  const [isMaximized, setIsMaximized] = useState(false);
  const [isCollapsing, setIsCollapsing] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const dragStartXRef = useRef(0);
  const dragStartWidthRef = useRef(DEFAULT_CHAT_WIDTH);
  const collapseTimeoutRef = useRef<number | null>(null);
  const chatMessagesRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!getAccessToken && !developerLiveReportEnabled) {
      return;
    }

    let isCurrent = true;
    async function loadReport(): Promise<void> {
      setReportState('loading');
      setReport(null);
      try {
        const accessToken = getAccessToken ? await getAccessToken() : undefined;
        const nextReport = await getAnomalyReport({
          period,
          basis,
          scope: reportScopeForGeography(geography),
        }, accessToken);
        if (!isCurrent) {
          return;
        }
        setReport(nextReport);
        setPeriodSeverityCache((current) => ({
          ...current,
          [periodSeverityCacheKey(geography, basis, period)]: highestPeriodSeverity(nextReport),
        }));
        setReportState(nextReport.outcome === 'ready' ? 'ready' : 'not_supported');
        setExpandedReportRow(null);
        setExpandedLineageRow(null);
      } catch {
        if (isCurrent) {
          setReportState('error');
        }
      }
    }
    void loadReport();

    return () => {
      isCurrent = false;
    };
  }, [
    basis,
    developerLiveReportEnabled,
    geography,
    getAccessToken,
    period,
  ]);

  useEffect(() => {
    setSeverityFilters([]);
    setRootCauseFilters([]);
    setMpgFilters([]);
  }, [geography, period]);

  useEffect(() => {
    const messages = chatMessagesRef.current;
    if (!messages || !isChatOpen) {
      return;
    }
    if (typeof messages.scrollTo === 'function') {
      messages.scrollTo({ top: messages.scrollHeight, behavior: 'smooth' });
      return;
    }
    messages.scrollTop = messages.scrollHeight;
  }, [agentAnswer, chatHistory, chatProgress, chatState, isChatOpen, streamedAnswer, submittedQuestion]);

  function openChat(): void {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setIsChatOpen(true);
  }

  function triggerMinimize(): void {
    if (collapseTimeoutRef.current !== null) {
      window.clearTimeout(collapseTimeoutRef.current);
    }
    setIsCollapsing(true);
    setIsMaximized(false);
    collapseTimeoutRef.current = window.setTimeout(() => {
      setIsCollapsing(false);
      collapseTimeoutRef.current = null;
    }, 240);
  }

  function closeChat(): void {
    if (collapseTimeoutRef.current !== null) {
      window.clearTimeout(collapseTimeoutRef.current);
      collapseTimeoutRef.current = null;
    }
    setIsChatOpen(false);
    setIsMaximized(false);
    setIsCollapsing(false);
  }

  function handleResizeStart(event: React.MouseEvent): void {
    event.preventDefault();
    setIsDragging(true);
    dragStartXRef.current = event.clientX;
    dragStartWidthRef.current = chatWidth;
  }

  function handleSplitterDoubleClick(): void {
    const maxW = getMaxChatWidth();
    setChatWidth((current) => (current >= maxW - 20 ? DEFAULT_CHAT_WIDTH : maxW));
  }

  function handleSplitterKeyDown(event: React.KeyboardEvent): void {
    const maxW = getMaxChatWidth();
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setChatWidth((current) => Math.min(current + 24, maxW));
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      setChatWidth((current) => Math.max(current - 24, MIN_CHAT_WIDTH));
    } else if (event.key === 'Home') {
      event.preventDefault();
      setChatWidth(MIN_CHAT_WIDTH);
    } else if (event.key === 'End') {
      event.preventDefault();
      setChatWidth(maxW);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      handleSplitterDoubleClick();
    }
  }

  useEffect(() => {
    if (!isDragging) {
      return;
    }
    const prevUserSelect = document.body.style.userSelect;
    const prevCursor = document.body.style.cursor;
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';

    const handleMouseMove = (event: MouseEvent) => {
      const deltaX = dragStartXRef.current - event.clientX;
      const maxW = getMaxChatWidth();
      const newWidth = Math.min(Math.max(dragStartWidthRef.current + deltaX, MIN_CHAT_WIDTH), maxW);
      setChatWidth(newWidth);
    };

    const handleMouseUp = () => {
      setIsDragging(false);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      document.body.style.userSelect = prevUserSelect;
      document.body.style.cursor = prevCursor;
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isDragging]);

  useEffect(() => {
    if (!isMaximized) {
      return;
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        triggerMinimize();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isMaximized, chatWidth]);

  async function submitChatQuestion(): Promise<void> {
    const trimmedQuestion = question.trim();
    if (!trimmedQuestion || chatState === 'loading' || chatState === 'in_progress') {
      return;
    }

    const priorConversation = conversationForChatHistory(chatHistory, submittedQuestion, agentAnswer);
    const conversationId = agentAnswer?.conversationId ?? chatHistory[chatHistory.length - 1]?.answer.conversationId;
    if (agentAnswer && submittedQuestion) {
      setChatHistory((history) => [...history, { question: submittedQuestion, answer: agentAnswer }]);
    }
    setSubmittedQuestion(trimmedQuestion);
    setQuestion('');
    setChatState(getAccessToken || developerServiceAccountEnabled ? 'in_progress' : 'error');
    setChatProgress([{ phase: 'planning', message: 'Connecting to the Agent.' }]);
    setStreamedAnswer('');
    setFeedbackRating(null);
    setFeedbackReason(null);
    setFeedbackState('idle');
    setAgentAnswer(null);

    try {
      const answer = getAccessToken
        ? await runAuthenticatedAgentStream(
          trimmedQuestion,
          await getAccessToken(),
          (event) => setChatProgress((current) => appendActivity(current, event)),
          (event) => setStreamedAnswer((current) => appendTextDelta(current, event)),
          priorConversation,
          conversationId,
        )
        : developerServiceAccountEnabled
          ? await runDeveloperServiceAccountAgentStream(
            trimmedQuestion,
            (event) => setChatProgress((current) => appendActivity(current, event)),
            (event) => setStreamedAnswer((current) => appendTextDelta(current, event)),
            priorConversation,
            conversationId,
          )
          : null;
      if (!answer) {
        return;
      }
      setAgentAnswer(answer);
      setChatState('answer');
    } catch (error) {
      if (error instanceof AgentStreamRequestError) {
        setChatState(
          error.kind === 'forbidden'
            ? 'access_denied'
            : error.kind === 'unauthenticated'
              ? 'reauthentication_required'
              : 'error',
        );
        return;
      }
      setChatState('error');
    }
  }

  async function submitFeedback(): Promise<void> {
    if (!agentAnswer || !feedbackRating || feedbackState === 'submitting') {
      return;
    }
    if (!getAccessToken) {
      setFeedbackState('preview');
      return;
    }

    setFeedbackState('submitting');
    try {
      await submitAnswerFeedback(
        agentAnswer.conversationId,
        feedbackRating,
        feedbackReason,
        await getAccessToken(),
        agentAnswer.turnId,
      );
      setFeedbackState('submitted');
    } catch {
      setFeedbackState('error');
    }
  }

  const reportRows = anomalyRows(report);
  const noiseRows = immaterialNoiseRows(report);
  const periodLabel = `${period} ${reportingYear}`;
  const rootCauseOptions = availableRootCauses(reportRows);
  const mpgOptions = availableMpgs(reportRows);
  const filteredRows = reportRows.filter(({ row }) => (
    (severityFilters.length === 0 || (row.severity !== null && severityFilters.includes(row.severity)))
    && (rootCauseFilters.length === 0 || rootCauseFilters.includes(row.rootCause))
    && (mpgFilters.length === 0 || (row.mpg !== undefined && mpgFilters.includes(row.mpg)))
  ));
  const filtersActive = severityFilters.length > 0 || rootCauseFilters.length > 0 || mpgFilters.length > 0;
  const severityGroups = buildSeverityGroups(filteredRows);

  return (
    <div className={styles.application}>
      <header className={styles.masthead}>
        <div className={styles.brand}><BrandMark size={28} tone="mono" /><Title1 className={styles.brandTitle}>CoS AI</Title1></div>
        {identity ? <IdentityMenu identity={identity} onSignOut={onSignOut} styles={styles} /> : <Button appearance="subtle" className={styles.sessionButton} onClick={onSignOut}>Sign out</Button>}
      </header>

      <div className={styles.workspaceBody}>
      <main className={styles.page}>
        <section className={styles.pageHeader} aria-label="Reporting context">
          <div><Caption1 className={styles.eyebrow}>Cost of Sales overview</Caption1><Title1 as="h1" className={styles.title}>Close analysis, {geography} · {period} {reportingYear}</Title1></div>
          <div className={styles.controls}>
            <GeographyPicker value={geography} onChange={setGeography} allowedMarkets={allowedMarkets} styles={styles} />
            <PeriodPicker value={period} onChange={setPeriod} severityByPeriod={periodSeveritiesForContext(periodSeverityCache, geography, basis)} styles={styles} />
          </div>
        </section>

        <ClosePulse report={report} reportState={reportState} geography={geography} period={period} basis={basis} styles={styles} />

        <section aria-labelledby="anomaly-monitor-title">
          <Title1 as="h2" id="anomaly-monitor-title" className={styles.sectionTitle}><LightbulbRegular className={styles.sectionIcon} aria-hidden="true" />Anomaly monitor</Title1>
          <div className={styles.statusBar} aria-label="Anomaly scan status" aria-busy={reportState === 'loading'}>
            {reportState === 'loading' ? <><Spinner size="extra-tiny" /><Caption1>Loading published report</Caption1></> : <>
              <div className={styles.severityItem}><span className={mergeClasses(styles.severityDot, styles.criticalDot)} aria-hidden="true" /><span className={styles.severityCount}>{report?.kpis?.criticalCount ?? '--'}</span> {severityDisplayLabel('CRITICAL')}</div>
              <div className={styles.severityItem}><span className={mergeClasses(styles.severityDot, styles.warningDot)} aria-hidden="true" /><span className={styles.severityCount}>{report?.kpis?.warningCount ?? '--'}</span> {severityDisplayLabel('WARNING')}</div>
              <div className={styles.severityItem}><span className={mergeClasses(styles.severityDot, styles.watchDot)} aria-hidden="true" /><span className={styles.severityCount}>{report?.kpis?.watchCount ?? '--'}</span> {severityDisplayLabel('WATCH')}</div>
              <div className={styles.severityItem}><span className={mergeClasses(styles.severityDot, styles.immaterialDot)} aria-hidden="true" /><span className={styles.severityCount}>{report?.kpis?.immaterialCount ?? '--'}</span> Immaterial</div>
              <span className={styles.statusDivider} aria-hidden="true" />
              <Caption1 className={styles.timestamp}>{formatLastUpdated(report?.lastUpdatedAt)}</Caption1>
            </>}
          </div>
        </section>

        <section className={styles.briefing} aria-labelledby="briefing-title" aria-busy={reportState === 'loading'}><Subtitle2 as="h2" id="briefing-title" className={styles.briefingTitle}>Anomaly briefing</Subtitle2><div className={styles.briefingText}>{reportState === 'loading' ? <div className={styles.briefingSkeleton} data-testid="anomaly-briefing-skeleton" aria-label="Loading anomaly briefing"><Skeleton animation="wave" appearance="translucent" className={styles.briefingSkeletonLong}><SkeletonItem shape="rectangle" size={12} /></Skeleton><Skeleton animation="wave" appearance="translucent" className={styles.briefingSkeletonMedium}><SkeletonItem shape="rectangle" size={12} /></Skeleton><Skeleton animation="wave" appearance="translucent" className={styles.briefingSkeletonShort}><SkeletonItem shape="rectangle" size={12} /></Skeleton></div> : reportState === 'error' ? <span role="alert">The published Snowflake report is unavailable. Try again later.</span> : reportState === 'not_supported' ? report?.message : formatBriefing(report?.summary).map((paragraph) => <p key={paragraph} className={styles.briefingParagraph}>{renderBriefingInlineMarkup(paragraph, styles.briefingCode)}</p>)}</div></section>

        {report && report.scope.level !== 'market' && reportState !== 'loading' ? <div className={styles.influenceSection}><InfluenceOverview report={report} allowedMarkets={allowedMarkets} styles={styles} onSelect={(influence) => {
          const nextGeography = geographyForInfluence(influence);
          if (nextGeography) {
            setGeography(nextGeography);
          }
        }} /></div> : null}
        {reportState === 'ready' && reportRows.length > 0 ? <div className={styles.tableToolbar} aria-label="Anomaly filters">
            <Caption1 className={styles.tableFilterSummary}>Showing {filteredRows.length} of {reportRows.length} outcomes</Caption1>
            <div className={styles.tableFilters}>
              <span className={styles.clearFiltersSlot}>{filtersActive ? <Tooltip content="Clear filters" relationship="label"><Button appearance="subtle" className={styles.clearFilters} icon={<ArrowResetRegular />} aria-label="Clear filters" onClick={() => { setSeverityFilters([]); setRootCauseFilters([]); setMpgFilters([]); }} /></Tooltip> : null}</span>
              <AnomalyFilterPicker ariaLabel="Filter anomalies by severity" defaultLabel="All severities" values={severityFilters} options={[{ value: 'CRITICAL', label: severityDisplayLabel('CRITICAL') }, { value: 'WARNING', label: severityDisplayLabel('WARNING') }, { value: 'WATCH', label: severityDisplayLabel('WATCH') }]} onChange={(values) => setSeverityFilters(values as SeverityFilter[])} styles={styles} />
              <AnomalyFilterPicker ariaLabel="Filter anomalies by root cause" defaultLabel="All root causes" values={rootCauseFilters} options={rootCauseOptions.map((rootCause) => ({ value: rootCause, label: formatRootCause(rootCause) }))} onChange={setRootCauseFilters} styles={styles} />
              <AnomalyFilterPicker ariaLabel="Filter anomalies by MPG" defaultLabel="All MPGs" values={mpgFilters} options={mpgOptions.map((mpg) => ({ value: mpg.code, label: mpg.name ? `${mpg.name} (MPG ${mpg.code})` : `MPG ${mpg.code}` }))} onChange={setMpgFilters} styles={styles} />
            </div>
          </div> : null}
        <section className={styles.table} aria-labelledby="anomaly-table-title">
          <div className={styles.tableHeader} id="anomaly-table-title"><span>Severity</span><span>Account · more coming soon</span><span className={styles.driverHeader}>Product / driver <span className={styles.driverLegend} aria-label="Driver chip legend"><span className={mergeClasses(styles.legendTag, styles.skuLegendTag)}>SKU</span><span className={mergeClasses(styles.legendTag, styles.mpgLegendTag)}>MPG</span></span></span><span>Deviation</span><span>Root cause</span></div>
          {reportState === 'loading' ? [0, 1].map((row) => <div key={row} className={styles.tableSkeletonRow} data-testid="anomaly-table-skeleton" aria-hidden="true"><Skeleton animation="wave" appearance="translucent" className={styles.tableSkeletonPrimary}><SkeletonItem shape="rectangle" size={12} /></Skeleton><Skeleton animation="wave" appearance="translucent" className={styles.tableSkeletonDetail}><SkeletonItem shape="rectangle" size={24} /></Skeleton><Skeleton animation="wave" appearance="translucent" className={styles.tableSkeletonTags}><SkeletonItem shape="rectangle" size={20} /></Skeleton><Skeleton animation="wave" appearance="translucent" className={styles.tableSkeletonImpact}><SkeletonItem shape="rectangle" size={12} /></Skeleton><Skeleton animation="wave" appearance="translucent" className={styles.tableSkeletonDetail}><SkeletonItem shape="rectangle" size={24} /></Skeleton></div>) : <>
          <Accordion multiple collapsible defaultOpenItems={severityGroups.map((group) => group.key)} className={styles.severityAccordion}>
          {severityGroups.map((group) => <AccordionItem key={group.key} value={group.key} className={styles.severityAccordionItem}>
            <AccordionHeader className={styles.severityAccordionHeader} button={{ className: styles.severityAccordionHeaderButton }}>{group.label}<span className={styles.severityAccordionCount}>{group.rows.length}</span></AccordionHeader>
            <AccordionPanel className={styles.severityAccordionPanel}>
          {group.rows.map(({ row, rowKey }) => {
            const isExpanded = expandedReportRow === rowKey;
            return <div key={rowKey}>
              <Button appearance="transparent" className={styles.anomalyRow} aria-expanded={isExpanded} onClick={() => setExpandedReportRow((current) => current === rowKey ? null : rowKey)}>
                <div>{row.severity ? <span className={mergeClasses(styles.severityBanner, severityBannerClassName(row.severity, styles))}>{severityDisplayLabel(row.severity)}</span> : null}</div>
                <div><span className={styles.rowTitle}>{row.accountName}</span><span className={styles.rowDescription}>{row.market} · Major {row.accountCode} · {period} {basis}</span></div>
                <DriverChips row={row} styles={styles} />
                <DeviationCell row={row} styles={styles} />
                <div><span className={styles.rowTitle}>{formatRootCause(row.rootCause)}</span><span className={styles.rowDescription}>{classificationSummary(row)}</span></div>
              </Button>
              {isExpanded ? <div className={styles.detail}>{mappingFinancialDrivers(row).length > 0 ? <MappingKeyFigures row={row} periodLabel={periodLabel} styles={styles} /> : hasMonetaryKeyFigures(row) ? <><div className={styles.keyFiguresHeader}><Caption1 className={styles.keyFiguresLabel}>Key figures</Caption1><span className={styles.keyFiguresPeriodPill}>{periodLabel}</span></div><div className={mergeClasses(styles.keyFigures, styles.keyFiguresQuad)}><KeyFigure label="Actual" value={row.actual} styles={styles} /><KeyFigure label="Budget" value={row.budget} styles={styles} /><KeyFigure label="Actual vs budget" value={row.varianceVsBudget} styles={styles} /><PercentFigure actual={row.actual} budget={row.budget} styles={styles} /></div></> : row.costDelta !== undefined ? <><Caption1 className={styles.keyFiguresLabel}>Rule evidence</Caption1><div className={styles.keyFiguresSingle}><UnitCostFigure value={row.costDelta} styles={styles} /></div></> : null}<div className={mergeClasses(styles.detailGrid, isClosedWithoutAction(row) && styles.detailGridSingle)}><CopyableNarrative label="Impact assessment" styles={styles}><ImpactAssessment row={row} className={styles.detailText} /></CopyableNarrative>{isClosedWithoutAction(row) ? null : <CopyableNarrative label="Recommended action" styles={styles}><div className={styles.detailText}>{recommendedAction(row)}</div></CopyableNarrative>}</div><Button appearance="subtle" className={mergeClasses(styles.lineageToggle, expandedLineageRow === rowKey && styles.lineageToggleExpanded)} icon={<DatabaseRegular />} aria-expanded={expandedLineageRow === rowKey} onClick={() => setExpandedLineageRow((current) => current === rowKey ? null : rowKey)}>Data sources &amp; lineage<span className={styles.lineageCount}>1 source</span><ChevronDownRegular className={styles.lineageChevron} aria-hidden="true" /></Button>{expandedLineageRow === rowKey ? <AnomalyLineage row={row} refreshRunId={report?.refreshRunId} materializationQueryId={report?.materializationQueryId} materializationQuerySql={report?.materializationQuerySql} styles={styles} /> : null}</div> : null}
            </div>;
          })}
            </AccordionPanel>
          </AccordionItem>)}
          </Accordion>
          {filtersActive && filteredRows.length === 0 ? <div className={styles.tableEmpty} role="status">No anomalies match the selected filters.</div> : null}
          {!filtersActive && (!report || reportRows.length === 0) ? <Button appearance="transparent" className={styles.anomalyRow} aria-expanded={isDetailOpen} onClick={() => setIsDetailOpen((isOpen) => !isOpen)}>
            <div><Caption1 className={styles.placeholderLabel}>Data pending</Caption1></div>
            <div><span className={styles.rowTitle}>Standard Cost of Sales</span><span className={styles.rowDescription}>Awaiting a governed anomaly outcome</span></div>
            <div className={styles.tagRow}><span className={styles.tag}>Product / driver</span></div>
            <Caption1 className={styles.placeholderLabel}>Deviation unavailable</Caption1>
            <Caption1 className={styles.placeholderLabel}>{isDetailOpen ? 'Hide details' : 'Show details'}</Caption1>
          </Button> : null}
          {!report && isDetailOpen ? <div className={styles.detail}>
            <div className={styles.detailGrid}>
              <div><Caption1 className={styles.detailLabel}>Key figures</Caption1><div className={styles.detailText}>Actual, budget, and variance figures will be shown here when an outcome is returned.</div></div>
              <div><Caption1 className={styles.detailLabel}>Impact assessment</Caption1><div className={styles.detailText}>The report's governed materiality and driver assessment will be shown here.</div></div>
              <div><Caption1 className={styles.detailLabel}>Recommended actions</Caption1><div className={styles.detailText}>Suggested close-review actions will be shown here when supplied by the report.</div></div>
            </div>
            <Button appearance="subtle" className={styles.lineageToggle} aria-expanded={isLineageOpen} onClick={() => setIsLineageOpen((isOpen) => !isOpen)}>Data sources &amp; lineage</Button>
            {isLineageOpen ? <div className={styles.lineage}>
              <Caption1 className={styles.lineageLabel}>Snowflake entities queried</Caption1><div className={styles.lineageText}>Permitted semantic sources will be listed here from the response metadata.</div>
              <Caption1 className={styles.lineageLabel}>Scope / point of view</Caption1><div className={styles.lineageText}>Market, product, account, period, and time-reference chips will be displayed here.</div>
              <Caption1 className={styles.lineageLabel}>Technical query</Caption1><div className={styles.lineageText}>Server-permitted generated SQL and query references will appear here when traceability data is available.</div>
              <Caption1 className={styles.lineageLabel}>How this figure was derived</Caption1><div className={styles.lineageText}>A response-grounded explanation and refresh timestamp will appear here.</div>
            </div> : null}
          </div> : null}</>}
        </section>

        <ImmaterialNoiseTable rows={noiseRows} scopeLevel={reportScopeForGeography(geography).level} period={period} basis={basis} styles={styles} />
      </main>

      {isChatOpen && (isMaximized || isCollapsing) ? (
        <div
          className={styles.chatMaximizedBackdrop}
          style={{ opacity: isCollapsing ? 0 : 1, pointerEvents: isCollapsing ? 'none' : 'auto' }}
          onClick={triggerMinimize}
          aria-hidden="true"
        />
      ) : null}

      {isChatOpen && (isMaximized || isCollapsing) ? (
        <div
          data-testid="chat-dock-spacer"
          className={styles.chatDockSpacer}
          style={{ width: `min(${chatWidth}px, 100vw)` }}
          aria-hidden="true"
        />
      ) : null}

      <InlineDrawer
        open={isChatOpen}
        position="end"
        className={mergeClasses(
          styles.chatDialogSurface,
          (isMaximized || isCollapsing) && styles.chatDialogSurfaceOverlay,
          isMaximized && styles.chatDialogSurfaceMaximized,
        )}
        style={(isMaximized || isCollapsing)
          ? (isCollapsing ? { width: `min(${chatWidth}px, 100vw)` } : undefined)
          : { width: `min(${chatWidth}px, 100vw)` }}
      >
        {!isMaximized && !isCollapsing ? (
          <div
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label="Resize Cost of Sales chat panel"
            aria-valuenow={chatWidth}
            aria-valuemin={MIN_CHAT_WIDTH}
            aria-valuemax={getMaxChatWidth()}
            className={mergeClasses(styles.resizeHandle, isDragging && styles.resizeHandleDragging)}
            onMouseDown={handleResizeStart}
            onDoubleClick={handleSplitterDoubleClick}
            onKeyDown={handleSplitterKeyDown}
          />
        ) : null}
        <div className={styles.chatDialogHeader}>
          <BrandMark size={30} tone="mono" />
          <div>
            <DrawerHeaderTitle className={styles.chatHeaderTitle}>Ask about Cost of Sales</DrawerHeaderTitle>
            <Caption1 className={styles.chatHeaderContext}>Get insights on Cost of Sales close analysis</Caption1>
          </div>
          <div className={styles.chatHeaderActions}>
            <Tooltip content={isMaximized ? 'Restore chat size' : 'Maximize chat'} relationship="label">
              <Button
                appearance="subtle"
                className={styles.chatClose}
                icon={isMaximized ? <ArrowMinimizeRegular /> : <ArrowExpandRegular />}
                aria-label={isMaximized ? 'Restore Cost of Sales chat size' : 'Maximize Cost of Sales chat'}
                onClick={() => (isMaximized ? triggerMinimize() : setIsMaximized(true))}
              />
            </Tooltip>
            <Tooltip content="Close chat" relationship="label">
              <Button appearance="subtle" className={styles.chatClose} icon={<DismissRegular />} aria-label="Close Cost of Sales chat" onClick={closeChat} />
            </Tooltip>
          </div>
        </div>
        <DrawerBody className={styles.chatDialogBody}>
          <div ref={chatMessagesRef} className={styles.chatMessages} aria-live="polite">
            {chatState === 'initial' ? <div className={styles.chatPreviewNote}>Welcome to the Cost of Sales chat. Ask your questions here.</div> : null}
            {chatHistory.map((turn, index) => <div key={`${turn.answer.conversationId}-${index}`} className={styles.chatTurn}>
              <div className={styles.chatUserMessage}>{turn.question}</div>
              <AgentAnswer answer={turn.answer} />
            </div>)}
            {chatState !== 'initial' ? <div className={styles.chatTurn}>
              <div className={styles.chatUserMessage}>{submittedQuestion}</div>
              {chatState === 'loading' ? <div className={styles.chatLoading}><Spinner size="tiny" /><Caption1>Connecting to the Agent.</Caption1></div> : null}
              {chatState === 'in_progress' ? <><ChatActivity progress={chatProgress} styles={styles} />{streamedAnswer ? <PartialAgentAnswer value={streamedAnswer} styles={styles} /> : null}</> : null}
              {chatState === 'access_denied' ? <div className={styles.chatPreviewNote} role="alert">This request is outside your available market scope. Ask about a permitted market.</div> : null}
              {chatState === 'reauthentication_required' ? <div className={styles.chatPreviewNote} role="alert">Your sign-in session has expired. {onReauthenticate ? <Button appearance="subtle" onClick={onReauthenticate}>Sign in again</Button> : null}</div> : null}
              {chatState === 'error' ? <div className={styles.chatPreviewNote} role="alert">The Cost of Sales Agent is unavailable. Try again later.</div> : null}
              {chatState === 'answer' && agentAnswer ? <>
              <AgentAnswer answer={agentAnswer} />
              <div className={styles.feedbackRow}>
                <Caption1 className={styles.feedbackPrompt}>Answer quality</Caption1>
                <Tooltip content="Helpful" relationship="label"><button type="button" className={mergeClasses(styles.feedbackButton, feedbackRating === 'helpful' ? styles.selectedHelpfulFeedback : styles.helpfulFeedback)} aria-label="Mark answer helpful" aria-pressed={feedbackRating === 'helpful'} onClick={() => { setFeedbackRating((rating) => rating === 'helpful' ? null : 'helpful'); setFeedbackReason(null); setFeedbackState('idle'); }}><ThumbLikeRegular className={styles.feedbackIcon} /></button></Tooltip>
                <Tooltip content="Not helpful" relationship="label"><button type="button" className={mergeClasses(styles.feedbackButton, feedbackRating === 'not_helpful' ? styles.selectedNotHelpfulFeedback : styles.notHelpfulFeedback)} aria-label="Mark answer not helpful" aria-pressed={feedbackRating === 'not_helpful'} onClick={() => { setFeedbackRating((rating) => rating === 'not_helpful' ? null : 'not_helpful'); setFeedbackReason(null); setFeedbackState('idle'); }}><ThumbDislikeRegular className={styles.feedbackIcon} /></button></Tooltip>
                {feedbackRating === 'not_helpful' ? <Dropdown aria-label="Feedback reason" className={styles.feedbackReason} placeholder="Choose a reason" selectedOptions={feedbackReason ? [feedbackReason] : []} onOptionSelect={(_, data) => { setFeedbackReason(data.optionValue as FeedbackReason); setFeedbackState('idle'); }}><Option value="incorrect_result">Incorrect result</Option><Option value="unclear_response">Unclear response</Option><Option value="missing_detail">Missing detail</Option></Dropdown> : null}
                {feedbackRating ? <Tooltip content={feedbackState === 'submitting' ? 'Sending feedback' : 'Send feedback'} relationship="label"><Button appearance="primary" className={styles.feedbackSubmit} icon={<SendRegular />} aria-label="Send feedback" onClick={submitFeedback} disabled={feedbackState === 'submitting'} /></Tooltip> : null}
                {feedbackState === 'submitted' ? <Caption1 className={styles.feedbackAcknowledgement} role="status">Feedback recorded and sent to the Agent.</Caption1> : null}
                {feedbackState === 'preview' ? <Caption1 className={styles.feedbackAcknowledgement} role="status">Feedback is available after signing in to the Agent.</Caption1> : null}
                {feedbackState === 'error' ? <Caption1 className={styles.feedbackError} role="alert">Feedback could not be sent. Try again.</Caption1> : null}
              </div>
              </> : null}
            </div> : null}
          </div>
          <div className={styles.chatComposer}>
            <div className={styles.chatQuestionField}>
              <Label htmlFor="cost-of-sales-question" className={styles.chatQuestionLabel}>Ask a Cost of Sales question</Label>
              <Textarea id="cost-of-sales-question" aria-label="Cost of Sales question" className={styles.chatInput} placeholder="How is France performing in AP6?" value={question} onChange={(_, data) => setQuestion(data.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void submitChatQuestion(); } }} disabled={chatState === 'loading' || chatState === 'in_progress'} />
            </div>
            <Tooltip content="Send question" relationship="label"><Button appearance="primary" className={styles.chatSend} icon={<SendRegular />} aria-label="Send question" onClick={submitChatQuestion} disabled={!question.trim() || (!getAccessToken && !developerServiceAccountEnabled) || chatState === 'loading' || chatState === 'in_progress'} /></Tooltip>
          </div>
        </DrawerBody>
      </InlineDrawer>
      </div>

      {!isChatOpen ? <Button appearance="primary" className={styles.chatFab} aria-label="Open Cost of Sales chat" onClick={openChat}><ChatRegular className={styles.chatIcon} /></Button> : null}
    </div>
  );
}

function ClosePulse({
  report,
  reportState,
  geography,
  period,
  basis,
  styles,
}: {
  report: AnomalyReportResponse | null;
  reportState: ReportState;
  geography: Geography;
  period: ReportingPeriod;
  basis: PeriodBasis;
  styles: ReturnType<typeof useStyles>;
}): ReactElement | null {
  if (reportState === 'loading') {
    return <section className={styles.kpiGrid} aria-label="Close pulse" aria-busy="true">
      {[0, 1, 2, 3].map((card) => <div key={card} className={styles.kpiCard} data-testid="close-pulse-skeleton"><Skeleton animation="wave" appearance="translucent" className={styles.kpiSkeletonValue}><SkeletonItem shape="rectangle" size={32} /></Skeleton><Skeleton animation="wave" appearance="translucent" className={styles.kpiSkeletonDetail}><SkeletonItem shape="rectangle" size={12} /></Skeleton></div>)}
    </section>;
  }
  if (reportState !== 'ready' || !report?.kpis) {
    return null;
  }

  const { totalCos, budgetCos } = report.kpis;
  const varianceAmount = totalCos !== undefined && budgetCos !== undefined ? totalCos - budgetCos : undefined;
  const variancePercent = varianceAmount !== undefined && budgetCos ? (varianceAmount / Math.abs(budgetCos)) * 100 : undefined;

  return <section className={styles.kpiGrid} aria-label="Close pulse" aria-busy="false">
    <article className={styles.kpiCard}><div className={styles.kpiLabel}>Total Cost of Sales</div><div className={styles.kpiValue}>{totalCos !== undefined ? formatCompactUsd(totalCos) : '--'}</div><div className={styles.kpiDetail}>{geography} · {period} {basis}</div></article>
    <article className={styles.kpiCard}><div className={styles.kpiLabel}>Variance vs budget</div><div className={styles.kpiValue}>{variancePercent !== undefined ? `${variancePercent > 0 ? '+' : ''}${variancePercent.toFixed(1)}%` : '--'}</div><div className={styles.kpiDetail}>{varianceAmount !== undefined ? `${varianceAmount > 0 ? 'Above' : 'Below'} budget by ${formatCompactUsd(Math.abs(varianceAmount))}` : 'Budget comparison unavailable'}</div></article>
    <article className={styles.kpiCard}><div className={styles.kpiLabel}>Anomalies detected</div><div className={styles.kpiValue}>{report.kpis.anomalyCount}</div><div className={styles.kpiDetail}>{report.kpis.criticalCount} critical · {report.kpis.warningCount} warning · {report.kpis.watchCount} watch{report.kpis.immaterialCount ? ` · ${report.kpis.immaterialCount} immaterial` : ''}</div></article>
    <article className={styles.kpiCard}><div className={styles.kpiLabel}>Top driver</div><div className={mergeClasses(styles.kpiValue, styles.kpiValueText)}>Standard CoS</div><div className={styles.kpiDetail}>Major 700 · further cost elements coming soon</div></article>
  </section>;
}

const IMMATERIAL_NOISE_SECTION = 'IMMATERIAL_NOISE';

function anomalyRows(report: AnomalyReportResponse | null): Array<{ row: AnomalyReportRow; rowKey: string }> {
  return report?.sections
    .filter((section) => section.kind !== IMMATERIAL_NOISE_SECTION)
    .flatMap((section, sectionIndex) => section.rows.map((row, index) => ({
      row,
      rowKey: `${sectionIndex}-${index}`,
    }))) ?? [];
}

// Internal severity keys (CRITICAL/WARNING/WATCH) stay wired to backend classification;
// only the user-facing wording changes here, per business feedback that "critical" reads as alarmist.
// Kept to single words so the badges stay compact at small sizes.
const SEVERITY_DISPLAY_LABEL: Record<'CRITICAL' | 'WARNING' | 'WATCH', string> = {
  CRITICAL: 'Priority',
  WARNING: 'Relevant',
  WATCH: 'Tracking',
};

function severityDisplayLabel(severity: 'CRITICAL' | 'WARNING' | 'WATCH'): string {
  return SEVERITY_DISPLAY_LABEL[severity];
}

const SEVERITY_GROUP_ORDER: Array<{ key: string; label: string; severity: AnomalyReportRow['severity'] }> = [
  { key: 'CRITICAL', label: severityDisplayLabel('CRITICAL'), severity: 'CRITICAL' },
  { key: 'WARNING', label: severityDisplayLabel('WARNING'), severity: 'WARNING' },
  { key: 'WATCH', label: severityDisplayLabel('WATCH'), severity: 'WATCH' },
];

// Groups rows by severity so the table can be browsed as collapsible sections instead of one long flat list.
function buildSeverityGroups(rows: Array<{ row: AnomalyReportRow; rowKey: string }>): Array<{ key: string; label: string; rows: Array<{ row: AnomalyReportRow; rowKey: string }> }> {
  const groups = SEVERITY_GROUP_ORDER
    .map((group) => ({ key: group.key, label: group.label, rows: rows.filter(({ row }) => row.severity === group.severity) }))
    .filter((group) => group.rows.length > 0);
  const otherRows = rows.filter(({ row }) => row.severity === null);
  if (otherRows.length > 0) {
    groups.push({ key: 'OTHER', label: 'Other', rows: otherRows });
  }
  return groups;
}

function immaterialNoiseRows(report: AnomalyReportResponse | null): AnomalyReportRow[] {
  return report?.sections.filter((section) => section.kind === IMMATERIAL_NOISE_SECTION)
    .flatMap((section) => section.rows) ?? [];
}

function availableRootCauses(rows: Array<{ row: AnomalyReportRow }>): string[] {
  return Array.from(new Set(rows.map(({ row }) => row.rootCause))).sort((left, right) => (
    formatRootCause(left).localeCompare(formatRootCause(right))
  ));
}

// A row's own MPG code may also appear among its drivers (at MPG level), which is the only place a name is carried.
function availableMpgs(rows: Array<{ row: AnomalyReportRow }>): Array<{ code: string; name?: string }> {
  const nameByCode = new Map<string, string | undefined>();
  for (const { row } of rows) {
    if (!row.mpg || nameByCode.has(row.mpg)) {
      continue;
    }
    const matchingDriver = row.drivers.find((driver) => driver.level === 'MPG' && driver.code === row.mpg);
    nameByCode.set(row.mpg, matchingDriver?.name);
  }
  return Array.from(nameByCode.entries())
    .map(([code, name]) => ({ code, name }))
    .sort((left, right) => (left.name ?? left.code).localeCompare(right.name ?? right.code));
}

function AnomalyFilterPicker({
  ariaLabel,
  defaultLabel,
  values,
  options,
  onChange,
  styles,
}: {
  ariaLabel: string;
  defaultLabel: string;
  values: string[];
  options: Array<{ value: string; label: string }>;
  onChange: (values: string[]) => void;
  styles: ReturnType<typeof useStyles>;
}): ReactElement {
  const [isOpen, setIsOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const firstSelectedLabel = options.find((option) => option.value === values[0])?.label;
  const selectedLabel = values.length === 0
    ? defaultLabel
    : values.length === 1
      ? firstSelectedLabel ?? defaultLabel
      : `${firstSelectedLabel ?? values[0]} +${values.length - 1}`;
  // Only worth the extra chrome once the list is long enough to need scrolling past.
  const isSearchable = options.length > 8;
  const visibleOptions = isSearchable && searchTerm.trim() !== ''
    ? options.filter((option) => option.label.toLowerCase().includes(searchTerm.trim().toLowerCase()))
    : options;

  return <Popover open={isOpen} onOpenChange={(_, data) => { setIsOpen(data.open); if (!data.open) { setSearchTerm(''); } }} positioning="below-end" trapFocus>
    <PopoverTrigger disableButtonEnhancement>
      <Button role="combobox" aria-label={ariaLabel} aria-expanded={isOpen} aria-haspopup="listbox" className={styles.tableFilter} iconPosition="after" icon={<ChevronDownRegular />}>{selectedLabel}</Button>
    </PopoverTrigger>
    <PopoverSurface className={styles.geographyPopover} aria-label={`${ariaLabel} options`}>
      {isSearchable ? <div className={styles.filterPickerSearch}>
        <Input
          className={styles.filterPickerSearchInput}
          contentBefore={<SearchRegular />}
          placeholder="Search…"
          aria-label={`Search ${ariaLabel.toLowerCase()}`}
          value={searchTerm}
          onChange={(_, data) => setSearchTerm(data.value)}
        />
      </div> : null}
      <div className={mergeClasses(styles.geographyList, isSearchable && styles.filterPickerList)} role="listbox" aria-multiselectable="true">
        {searchTerm.trim() === '' ? <Button role="option" aria-selected={values.length === 0} appearance="subtle" className={mergeClasses(styles.geographyOption, values.length === 0 && styles.geographyOptionSelected)} onClick={() => onChange([])}><span className={styles.geographyOptionLabel}>{defaultLabel}</span>{values.length === 0 ? <CheckmarkRegular className={styles.geographyOptionIcon} aria-hidden="true" /> : null}</Button> : null}
        {visibleOptions.map((option) => {
          const isSelected = values.includes(option.value);
          return <Button key={option.value} role="option" aria-selected={isSelected} appearance="subtle" className={mergeClasses(styles.geographyOption, isSelected && styles.geographyOptionSelected)} onClick={() => onChange(isSelected ? values.filter((value) => value !== option.value) : [...values, option.value])}><span className={styles.geographyOptionLabel}>{option.label}</span>{isSelected ? <CheckmarkRegular className={styles.geographyOptionIcon} aria-hidden="true" /> : null}</Button>;
        })}
        {visibleOptions.length === 0 ? <div className={styles.filterPickerEmpty} role="status">No matches</div> : null}
      </div>
    </PopoverSurface>
  </Popover>;
}

function IdentityMenu({
  identity,
  onSignOut,
  styles,
}: {
  identity: WorkspaceIdentity;
  onSignOut: () => void;
  styles: ReturnType<typeof useStyles>;
}): ReactElement {
  const initials = identityInitials(identity);
  const scopeLabel = identity.scopeLabel ?? 'Market access unavailable';

  return (
    <Menu positioning="below-end">
      <MenuTrigger disableButtonEnhancement>
        <Button appearance="subtle" className={styles.identityButton} aria-label={`Account menu for ${identity.name}`}>
          <span className={styles.identityText}><span className={styles.identityName}>{identity.name}</span><span className={styles.identityProfile}>{scopeLabel}</span></span>
          <span className={styles.identityAvatar} aria-hidden="true">{initials}</span>
        </Button>
      </MenuTrigger>
      <MenuPopover className={styles.identityMenu}>
        <div className={styles.identityCard}>
          <span className={styles.identityCardAvatar} aria-hidden="true">{initials}</span>
          <span className={styles.identityCardText}>
            <span className={styles.identityCardName}>{identity.name}</span>
            <Caption1 className={styles.identityCardScope}>{identity.profileCode ? `${identity.profileCode} · ${scopeLabel}` : scopeLabel}</Caption1>
          </span>
        </div>
        {identity.allowedMarkets.length > 0
          ? <div className={styles.identityMarkets} aria-label="Authorized markets">{identity.allowedMarkets.map((market) => <span key={market} className={styles.identityMarketChip}>{market}</span>)}</div>
          : <Caption1 className={styles.identityScopeNotice} role="status">No market access is configured for your account.</Caption1>}
        <MenuDivider />
        <MenuList>
          <MenuItem icon={<SignOutRegular />} onClick={onSignOut}>Sign out</MenuItem>
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}

function identityInitials(identity: WorkspaceIdentity): string {
  const nameParts = identity.name.trim().split(/\s+/).filter(Boolean);
  if (nameParts.length >= 2) {
    return `${nameParts[0][0]}${nameParts[nameParts.length - 1][0]}`.toUpperCase();
  }
  return (nameParts[0] ?? '?').slice(0, 2).toUpperCase();
}

// The shimmering "current step" label stays short and static per phase so it
// never has to reflow around long, constantly-growing thinking text.
const ANALYSIS_STEP_LABEL = 'Reasoning through the analysis.';

// Thinking deltas sometimes carry runs of 3+ newlines between sentences;
// collapse those to a single paragraph break so spacing stays even.
function normalizeThinkingText(text: string): string {
  return text.replace(/\n{3,}/g, '\n\n').trim();
}

function ChatActivity({
  progress,
  styles,
}: {
  progress: AgentProgressEvent[];
  styles: ReturnType<typeof useStyles>;
}): ReactElement {
  const current = progress[progress.length - 1];
  const completed = progress.slice(0, -1);
  const stepLabel = current?.phase === 'analysis' ? ANALYSIS_STEP_LABEL : current?.message ?? 'Connecting to the Agent.';

  return <div className={styles.chatActivity} role="status" aria-live="polite">
    {completed.length ? <div className={styles.chatActivityHistory} aria-label="Agent activity">
      {completed.map((event, index) => event.phase === 'analysis'
        ? <Accordion key={`${event.phase}-${index}`} collapsible className={styles.chatActivityThinkingLog}>
          <AccordionItem value="thinking">
            <AccordionHeader className={styles.chatActivityThinkingLogHeader} button={{ className: styles.chatActivityThinkingLogHeaderButton }}>{ANALYSIS_STEP_LABEL}</AccordionHeader>
            <AccordionPanel className={styles.chatActivityThinkingLogPanel}><p className={styles.chatActivityThinkingLogText}>{normalizeThinkingText(event.message)}</p></AccordionPanel>
          </AccordionItem>
        </Accordion>
        : <Caption1 key={`${event.phase}-${index}`} className={styles.chatActivityCompleted}>{event.message}</Caption1>)}
    </div> : null}
    {current?.phase === 'analysis' ? <div className={styles.chatActivityThinking}>
      <p className={styles.chatActivityThinkingText}>{normalizeThinkingText(current.message)}</p>
    </div> : null}
    <div className={styles.chatActivityCurrent}><Spinner size="tiny" /><Caption1 key={current?.phase ?? 'connecting'} className={styles.chatActivityCurrentMessage} data-stage={stepLabel}>{stepLabel}</Caption1></div>
  </div>;
}

const MAX_THINKING_CHARS = 2_000;

function appendActivity(
  current: AgentProgressEvent[],
  next: AgentProgressEvent,
): AgentProgressEvent[] {
  const last = current[current.length - 1];
  // Thinking arrives as many small token deltas; flow them into one growing
  // sentence per phase instead of one bullet per fragment. The full text is
  // rendered in a bottom-anchored, top-fading box, so keeping a generous
  // rolling window here only bounds memory, not what's visible.
  if (next.phase === 'analysis' && last?.phase === 'analysis') {
    const merged = `${last.message}${next.message}`.slice(-MAX_THINKING_CHARS);
    return [...current.slice(0, -1), { phase: next.phase, message: merged }];
  }
  if (current.some((event) => event.phase === next.phase && event.message === next.message)) {
    return current;
  }
  return [...current, next].slice(-6);
}

function appendTextDelta(current: string, next: AgentTextDeltaEvent): string {
  return `${current}${next.text}`.slice(0, 32_000);
}

function PartialAgentAnswer({
  value,
  styles,
}: {
  value: string;
  styles: ReturnType<typeof useStyles>;
}): ReactElement {
  return <section className={styles.chatAnswer} aria-label="Streaming Agent answer">
    <div className={styles.chatAnswerHeading}><span className={styles.chatAnswerDot} aria-hidden="true" />Answer</div>
    <div className={styles.chatAnswerText}><MarkdownText value={renderableStreamingMarkdown(value)} /></div>
  </section>;
}

function renderableStreamingMarkdown(value: string): string {
  let renderableValue = value;
  for (const marker of ['**', '__', '`']) {
    const markerCount = renderableValue.split(marker).length - 1;
    if (markerCount % 2 !== 0) {
      const markerIndex = renderableValue.lastIndexOf(marker);
      renderableValue = `${renderableValue.slice(0, markerIndex)}${renderableValue.slice(markerIndex + marker.length)}`;
    }
  }
  return renderableValue;
}

function highestPeriodSeverity(report: AnomalyReportResponse): PeriodSeverity {
  if (report.outcome !== 'ready' || !report.kpis) {
    return 'NONE';
  }
  if (report.kpis.criticalCount > 0) {
    return 'CRITICAL';
  }
  if (report.kpis.warningCount > 0) {
    return 'WARNING';
  }
  if (report.kpis.watchCount > 0) {
    return 'WATCH';
  }
  return 'NONE';
}

function periodSeverityCacheKey(geography: Geography, basis: PeriodBasis, period: ReportingPeriod): string {
  return `${geography}|${basis}|${period}`;
}

function periodSeveritiesForContext(cache: Record<string, PeriodSeverity>, geography: Geography, basis: PeriodBasis): Partial<Record<ReportingPeriod, PeriodSeverity>> {
  const severities: Partial<Record<ReportingPeriod, PeriodSeverity>> = {};
  for (const period of reportingPeriods) {
    const severity = cache[periodSeverityCacheKey(geography, basis, period)];
    if (severity) {
      severities[period] = severity;
    }
  }
  return severities;
}

function periodSeverityLabel(period: ReportingPeriod, severity?: PeriodSeverity): string {
  if (!severity) {
    return period;
  }
  return severity === 'NONE' ? `${period}, no reported anomalies` : `${period}, highest severity ${severityDisplayLabel(severity).toLowerCase()}`;
}

function periodSeverityClassName(severity: PeriodSeverity, styles: ReturnType<typeof useStyles>): string {
  if (severity === 'CRITICAL') {
    return styles.periodCriticalDot;
  }
  if (severity === 'WARNING') {
    return styles.periodWarningDot;
  }
  if (severity === 'WATCH') {
    return styles.periodWatchDot;
  }
  return styles.periodNoneDot;
}

function reportScopeForGeography(geography: Geography): { level: ReportScopeLevel; value?: string } {
  if (geography === 'Global') {
    return { level: 'global' };
  }
  if (geography.endsWith(' cluster')) {
    return { level: 'cluster', value: geography.slice(0, -' cluster'.length).toUpperCase() };
  }
  return { level: 'market', value: geography };
}

function geographyForInfluence(influence: AnomalyScopeInfluence): Geography | undefined {
  if (influence.level === 'cluster' && ['EUROPE', 'LATAM'].includes(influence.label)) {
    return `${influence.label === 'EUROPE' ? 'Europe' : influence.label} cluster` as Geography;
  }
  if (influence.level === 'market' && ['France', 'Argentina', 'Uruguay', 'Paraguay'].includes(influence.label)) {
    return influence.label as Geography;
  }
  return undefined;
}

function InfluenceOverview({
  report,
  allowedMarkets,
  styles,
  onSelect,
}: {
  report: AnomalyReportResponse;
  allowedMarkets: string[];
  styles: ReturnType<typeof useStyles>;
  onSelect: (influence: AnomalyScopeInfluence) => void;
}): ReactElement {
  const [expandedInfluence, setExpandedInfluence] = useState<string | null>(null);
  const firstColumn = report.scope.level === 'global' ? 'Cluster or standalone market' : 'Market';
  return <section className={styles.table} aria-label={report.scope.level === 'global' ? 'Global anomaly influence' : 'Cluster anomaly influence'}>
    <div className={styles.influenceHeader}><span>{firstColumn}</span><span>Contribution to anomalies</span><span>Severity mix</span><span>Leading root cause</span></div>
    {report.influences.length === 0 ? <div className={styles.influenceEmpty}>No child geography contributed anomalies in this reporting scope.</div> : report.influences.map((influence) => {
      const drillDownGeography = geographyForInfluence(influence);
      const canDrillDown = drillDownGeography !== undefined && isGeographyPermitted(drillDownGeography, allowedMarkets);
      const share = Math.min(100, Math.max(0, influence.shareOfParent * 100));
      const influenceKey = `${influence.level}-${influence.key}`;
      const detailId = `${influenceKey}-anomaly-detail`;
      const isExpanded = expandedInfluence === influenceKey;
      return <div key={influenceKey} className={styles.influenceItem}>
      <Button appearance="transparent" className={styles.influenceRow} aria-expanded={isExpanded} aria-controls={detailId} onClick={() => setExpandedInfluence((current) => current === influenceKey ? null : influenceKey)} aria-label={`${isExpanded ? 'Hide' : 'Show'} ${influence.label} anomaly details`}>
        <div className={styles.influenceName}><div><span className={styles.rowTitle}>{influence.label}</span><span className={styles.rowDescription}>{influence.level === 'cluster' ? 'Cluster' : report.scope.level === 'global' ? 'Standalone market' : 'Market'}</span></div></div>
        <div className={styles.influenceContribution}><span className={styles.influenceShare}>{share.toFixed(1)}%</span><div className={styles.influenceTrack} role="progressbar" aria-label={`${influence.label} contributes ${share.toFixed(1)}% of anomalies`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Number(share.toFixed(1))}><span className={styles.influenceFill} style={{ width: `${share}%` }} /></div></div>
        <div className={styles.influenceMetrics}>{influence.anomalyCount} anomalies<br />{influence.criticalCount} {severityDisplayLabel('CRITICAL').toLowerCase()} · {influence.warningCount} {severityDisplayLabel('WARNING').toLowerCase()} · {influence.watchCount} {severityDisplayLabel('WATCH').toLowerCase()}</div>
        <div><span className={styles.rowTitle}>{influence.leadingRootCause ? formatRootCause(influence.leadingRootCause) : 'No leading root cause'}</span><span className={styles.rowDescription}>{influence.leadingRootCause ? `${influence.leadingRootCauseCount} anomalies` : 'No classified outcomes'}</span></div>
      </Button>
      {canDrillDown ? <Tooltip content={`Open ${influence.label} view`} relationship="label"><Button appearance="subtle" className={styles.influenceDrillDown} icon={<SearchRegular />} aria-label={`Open ${influence.label} view`} onClick={() => onSelect(influence)} /></Tooltip> : null}
      <div id={detailId} className={mergeClasses(styles.influenceDetailDisclosure, isExpanded && styles.influenceDetailDisclosureOpen)} aria-hidden={!isExpanded}><div className={styles.influenceDetailClip}><InfluenceDetail influence={influence} report={report} styles={styles} /></div></div>
      </div>;
    })}
  </section>;
}

function InfluenceDetail({ influence, report, styles }: { influence: AnomalyScopeInfluence; report: AnomalyReportResponse; styles: ReturnType<typeof useStyles> }): ReactElement {
  const rootCause = influence.leadingRootCause ? formatRootCause(influence.leadingRootCause) : 'No leading root cause was identified';
  return <div className={styles.influenceDetail}>
    <div><Caption1 className={styles.detailLabel}>Anomaly profile</Caption1><div className={styles.influenceDescription}>{influence.label} contributes {influence.anomalyCount} of {report.kpis?.anomalyCount ?? influence.anomalyCount} anomalies in this view. {rootCause} is the most frequent cause, accounting for {influence.leadingRootCauseCount} anomalies.</div></div>
    <div><Caption1 className={styles.detailLabel}>Contribution by severity</Caption1><div className={styles.severityGaugeList}>
      <SeverityContributionGauge severity="CRITICAL" count={influence.criticalCount} parentCount={report.kpis?.criticalCount ?? 0} fillClassName={styles.severityCriticalFill} styles={styles} />
      <SeverityContributionGauge severity="WARNING" count={influence.warningCount} parentCount={report.kpis?.warningCount ?? 0} fillClassName={styles.severityWarningFill} styles={styles} />
      <SeverityContributionGauge severity="WATCH" count={influence.watchCount} parentCount={report.kpis?.watchCount ?? 0} fillClassName={styles.severityWatchFill} styles={styles} />
    </div></div>
  </div>;
}

function SeverityContributionGauge({ severity, count, parentCount, fillClassName, styles }: { severity: 'CRITICAL' | 'WARNING' | 'WATCH'; count: number; parentCount: number; fillClassName: string; styles: ReturnType<typeof useStyles> }): ReactElement {
  const percentage = parentCount > 0 ? Math.min(100, Math.max(0, (count / parentCount) * 100)) : 0;
  const percentageLabel = parentCount > 0 ? `${percentage.toFixed(1)}%` : 'N/A';
  const label = severityDisplayLabel(severity);
  return <div className={styles.severityGauge}><span className={mergeClasses(styles.severityBanner, severityBannerClassName(severity, styles))}>{label}</span><span className={styles.severityGaugeValue}>{percentageLabel}</span><div className={styles.influenceTrack} role="progressbar" aria-label={`${label} contribution: ${percentageLabel} (${count} of ${parentCount})`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Number(percentage.toFixed(1))}><span className={mergeClasses(styles.influenceFill, fillClassName)} style={{ width: `${percentage}%` }} /></div><span className={styles.severityGaugeCount}>{count} out of {parentCount}</span></div>;
}

function formatLastUpdated(lastUpdatedAt: string | undefined): string {
  if (!lastUpdatedAt) {
    return 'Last update unavailable';
  }
  const timestamp = new Date(lastUpdatedAt);
  if (Number.isNaN(timestamp.getTime())) {
    return 'Last update unavailable';
  }
  return `Last update: ${new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(timestamp)}`;
}

function formatUsd(value: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(value);
}

function formatCompactUsd(value: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(value);
}

function ImmaterialNoiseTable({ rows, scopeLevel, period, basis, styles }: {
  rows: AnomalyReportRow[];
  scopeLevel: ReportScopeLevel;
  period: ReportingPeriod;
  basis: PeriodBasis;
  styles: ReturnType<typeof useStyles>;
}): ReactElement | null {
  if (rows.length === 0) {
    return null;
  }
  const total = rows.reduce((sum, row) => sum + ((row.actual ?? 0) - (row.budget ?? 0)), 0);
  const drivers = topBelowThresholdDrivers(rows);
  return <div className={styles.noiseSection}>
    <div className={styles.noiseTitleRow}>
      <Subtitle2 as="h2" id="noise-table-title" className={styles.noiseTitle}>Below materiality threshold</Subtitle2>
      <Caption1 className={styles.noiseSummary}>
        Excluded from the outcomes above. Net <strong>{formatUsd(total)}</strong> across {rows.length} {rows.length === 1 ? 'market' : 'markets'}.
      </Caption1>
    </div>
    <section className={styles.table} aria-labelledby="noise-table-title">
      <div className={styles.noiseHeader}><span>Rank</span><span>Account · more coming soon</span><span className={styles.driverHeader}>Product / driver <span className={styles.driverLegend} aria-label="Driver chip legend"><span className={mergeClasses(styles.legendTag, styles.mpgLegendTag)}>MPG</span></span></span><span>Deviation</span><span>{scopeLevel === 'global' ? 'Cluster' : 'Market'}</span></div>
      {drivers.length === 0
        ? <div className={styles.noiseEmpty} role="status">No below-threshold MPG drivers were published for this scope.</div>
        : drivers.map((driver, index) => <div key={`${driver.market}-${driver.code}`} className={styles.noiseRow}>
          <div><span className={styles.noiseRank}>#{index + 1}</span></div>
          <div>
            <span className={styles.rowTitle}>{driver.accountName}</span>
            <span className={styles.rowDescription}>Major {driver.accountCode} · {period} {basis}</span>
          </div>
          <div className={styles.tagRow}>
            <Tooltip content={`MPG code ${driver.code}`} relationship="label">
              <span className={styles.tag} tabIndex={0} aria-label={`${driver.name ?? driver.code}; MPG code ${driver.code}`}>{driver.name ?? driver.code}</span>
            </Tooltip>
          </div>
          <div><DeviationIndicator actual={driver.actual} variance={driver.variance} budget={driver.budget} styles={styles} /></div>
          <div>
            <span className={styles.rowTitle}>{scopeLevel === 'global' ? driver.cluster || 'Unassigned' : driver.market || 'Unassigned'}</span>
            {scopeLevel === 'global' ? <span className={styles.rowDescription}>{driver.market || 'Unassigned'}</span> : null}
          </div>
        </div>)}
    </section>
  </div>;
}

type BelowThresholdDriver = {
  code: string;
  name?: string;
  cluster: string;
  market: string;
  accountCode: string;
  accountName: string;
  actual?: number;
  budget?: number;
  variance: number;
};

// Each row already carries its market's five largest below-threshold MPGs, so the
// scope-wide top five is always contained in the union of those per-market lists.
function topBelowThresholdDrivers(rows: AnomalyReportRow[]): BelowThresholdDriver[] {
  return rows
    .flatMap((row) => row.drivers
      .filter((driver) => driver.level === 'MPG')
      .map((driver) => ({
        code: driver.code,
        name: driver.name,
        cluster: row.cluster,
        market: row.market,
        accountCode: row.accountCode,
        accountName: row.accountName,
        actual: driver.actualAmount,
        budget: driver.budgetAmount,
        variance: driver.varianceAmount ?? driver.impactAmount ?? 0,
      })))
    .sort((a, b) => Math.abs(b.variance) - Math.abs(a.variance))
    .slice(0, 5);
}

function formatBriefing(summary: string | undefined): string[] {
  const fallback = 'The governed anomaly briefing will summarize detected outcomes, material drivers, and the period context after the report service is connected. No financial or anomaly data is shown until an authenticated report is available.';
  const paragraphs = enhanceLegacyBriefing(userFacingNarrative(summary ?? fallback)).split(/\r?\n\s*\r?\n/).map((paragraph) => paragraph.trim()).filter(Boolean);
  return paragraphs.length > 0 ? paragraphs : [fallback];
}

function enhanceLegacyBriefing(summary: string): string {
  if (summary.includes('**') || summary.includes('`')) {
    return summary;
  }
  return summary
    .replace(/\b(\d+ (?:anomalies|material tickets|critical|warnings?|watch outcomes|critical anomalies))\b/gi, '**$1**')
    .replace(/\((([A-Z][A-Z_]+))\)/g, '(`$1`)');
}

function renderBriefingInlineMarkup(text: string, codeClassName: string): ReactNode[] {
  return text.split(/(\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]+`)/g).filter(Boolean).map((token, index) => {
    if (token.startsWith('**') && token.endsWith('**')) {
      return <strong key={index}>{token.slice(2, -2)}</strong>;
    }
    if (token.startsWith('*') && token.endsWith('*')) {
      return <em key={index}>{token.slice(1, -1)}</em>;
    }
    if (token.startsWith('`') && token.endsWith('`')) {
      return <code key={index} className={codeClassName}>{token.slice(1, -1)}</code>;
    }
    return token;
  });
}

function severityBannerClassName(
  severity: 'CRITICAL' | 'WARNING' | 'WATCH',
  styles: ReturnType<typeof useStyles>,
): string {
  if (severity === 'CRITICAL') {
    return styles.criticalBanner;
  }
  if (severity === 'WARNING') {
    return styles.warningBanner;
  }
  return styles.watchBanner;
}

function DeviationIndicator({
  actual,
  variance,
  budget,
  styles,
}: {
  actual: number | undefined;
  variance: number | undefined;
  budget: number | undefined;
  styles: ReturnType<typeof useStyles>;
}): ReactElement {
  if (variance === undefined) {
    return <Caption1 className={styles.placeholderLabel}>Deviation unavailable</Caption1>;
  }
  if (budget === undefined) {
    return <div className={styles.deviationMetric}><span className={styles.deviationValue}>{formatUsd(variance)}</span></div>;
  }
  if (budget === 0) {
    return <div className={styles.deviationMetric}><PercentageDeviation value={variance >= 0 ? 100 : -100} styles={styles} /><Caption1 className={styles.deviationAmount}>{formatUsd(variance)}</Caption1></div>;
  }
  if (actual === 0) {
    return <div className={styles.deviationMetric}><PercentageDeviation value={-100} styles={styles} /><Caption1 className={styles.deviationAmount}>{formatUsd(variance)}</Caption1></div>;
  }
  const deviation = (variance / Math.abs(budget)) * 100;
  return <div className={styles.deviationMetric}><PercentageDeviation value={deviation} styles={styles} /><Caption1 className={styles.deviationAmount}>{formatUsd(variance)}</Caption1></div>;
}

function PercentageDeviation({ value, styles }: { value: number; styles: ReturnType<typeof useStyles> }): ReactElement {
  const isIncrease = value >= 0;
  const displayValue = `${isIncrease ? '+' : ''}${value.toFixed(1)}%`;
  return <span className={styles.deviationValue} aria-label={`${isIncrease ? 'Increase' : 'Decrease'} ${displayValue}`}><span className={mergeClasses(styles.deviationTriangle, isIncrease ? styles.deviationTriangleUp : styles.deviationTriangleDown)} aria-hidden="true" /><span>{displayValue}</span></span>;
}

function DeviationCell({ row, styles }: { row: AnomalyReportRow; styles: ReturnType<typeof useStyles> }): ReactElement {
  const mappedMpgs = mappingFinancialDrivers(row);
  if (mappedMpgs.length === 0) {
    return <DeviationIndicator actual={row.actual} variance={row.varianceVsBudget} budget={row.budget} styles={styles} />;
  }
  return <div className={styles.mappingDeviationList}>{mappedMpgs.map((driver) => {
    const actual = driver.actualAmount as number;
    const budget = driver.budgetAmount as number;
    const variance = driver.varianceAmount ?? actual - budget;
    const deviation = budget === 0 ? (variance >= 0 ? 100 : -100) : (variance / Math.abs(budget)) * 100;
    return <div key={driver.code} className={styles.mappingDeviationItem} aria-label={`MPG ${driver.code} deviation`}>
      <div className={styles.mappingDeviationHeader}><PercentageDeviation value={deviation} styles={styles} /><span className={styles.mappingDeviationCode}>{driver.code}</span></div>
    </div>;
  })}</div>;
}

function MappingKeyFigures({ row, periodLabel, styles }: { row: AnomalyReportRow; periodLabel: string; styles: ReturnType<typeof useStyles> }): ReactElement {
  return <><div className={styles.keyFiguresHeader}><Caption1 className={styles.keyFiguresLabel}>Key figures</Caption1><span className={styles.keyFiguresPeriodPill}>{periodLabel}</span></div><div className={styles.mappingKeyFigures}>{mappingFinancialDrivers(row).map((driver) => {
    const actual = driver.actualAmount as number;
    const budget = driver.budgetAmount as number;
    const variance = driver.varianceAmount ?? actual - budget;
    return <section key={driver.code} aria-label={`MPG ${driver.code} key figures`}><div className={styles.mappingKeyFigureHeading}>{driver.name ?? 'MPG name unavailable'}<span className={styles.mappingKeyFigureCode}>MPG {driver.code}</span></div><div className={styles.keyFigures}><KeyFigure label="Actual" value={actual} styles={styles} /><KeyFigure label="Budget" value={budget} styles={styles} /><KeyFigure label="Actual vs budget" value={variance} styles={styles} variance favorable={actual < budget} /></div></section>;
  })}</div></>;
}

function mappingFinancialDrivers(row: AnomalyReportRow): AnomalyReportDriver[] {
  return row.rootCause === 'MAPPING_ISSUE'
    ? row.drivers.filter((driver) => driver.level === 'MPG' && driver.actualAmount !== undefined && driver.budgetAmount !== undefined)
    : [];
}

function KeyFigure({
  label,
  value,
  styles,
  variance = false,
  favorable = false,
}: {
  label: string;
  value: number | undefined;
  styles: ReturnType<typeof useStyles>;
  variance?: boolean;
  favorable?: boolean;
}): ReactElement {
  return <div><div className={mergeClasses(styles.keyFigureValue, variance ? favorable ? styles.favorableDeviation : styles.varianceFigureValue : undefined)}>{value === undefined ? 'Not available' : formatUsd(value)}</div><Caption1 className={styles.detailLabel}>{label}</Caption1></div>;
}

function PercentFigure({ actual, budget, styles }: { actual: number | undefined; budget: number | undefined; styles: ReturnType<typeof useStyles> }): ReactElement {
  if (actual === undefined || budget === undefined || budget === 0) {
    return <div><div className={styles.keyFigureValue}>Not available</div><Caption1 className={styles.detailLabel}>Actual vs budget %</Caption1></div>;
  }
  const percent = ((actual - budget) / Math.abs(budget)) * 100;
  const isIncrease = percent >= 0;
  return <div><div className={mergeClasses(styles.keyFigureValue, styles.percentFigureValue)}><span className={mergeClasses(styles.deviationTriangle, isIncrease ? styles.deviationTriangleUp : styles.deviationTriangleDown)} aria-hidden="true" />{Math.abs(percent).toFixed(1)}%</div><Caption1 className={styles.detailLabel}>Actual vs budget %</Caption1></div>;
}

// Copies the rendered narrative's plain text so users can paste it into notes without re-typing it.
function CopyableNarrative({ label, children, styles }: { label: string; children: ReactNode; styles: ReturnType<typeof useStyles> }): ReactElement {
  const textRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);

  async function handleCopy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(textRef.current?.textContent ?? '');
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  return <div className={styles.detailLabelRowHover}>
    <div className={styles.detailLabelRow}>
      <Caption1 className={styles.detailLabel}>{label}</Caption1>
      <Tooltip content={copied ? 'Copied' : `Copy ${label.toLowerCase()}`} relationship="label">
        <Button appearance="subtle" className={mergeClasses(styles.narrativeCopyButton, 'narrative-copy-button')} icon={copied ? <CheckmarkRegular /> : <CopyRegular />} aria-label={`Copy ${label.toLowerCase()}`} onClick={() => void handleCopy()} />
      </Tooltip>
    </div>
    <div ref={textRef}>{children}</div>
  </div>;
}

function ImpactAssessment({ row, className }: { row: AnomalyReportRow; className: string }): ReactElement {
  if (row.rootCause === 'UNASSIGNED_MATERIAL') {
    const shareText = unassignedShareText(row);
    return <div className={className}>Unassigned postings carry {row.unassignedVariance === undefined ? 'an amount that is not available' : <strong>{formatUsd(row.unassignedVariance)}</strong>}{shareText}. {shareText === '' ? '' : `${severityRationale(row)} `}Impact cannot be attributed to a SKU until the unassigned postings are reclassified. The MPG's net actual-versus-budget variance is shown in the key figures above.</div>;
  }
  if (row.rootCause === 'MAPPING_ISSUE') {
    return <div className={className}>Impact cannot be attributed reliably while one SKU maps to multiple MPGs. Review the actual and budget allocation by MPG before quantifying the impact.</div>;
  }
  const assessmentEvidence = userFacingNarrative(row.evidence ?? row.comments);
  const priceOffsetText = 'The remaining variance reflects a price offset.';
  const priceOffsetNote = isMostlyVolume(row) && !assessmentEvidence.includes(priceOffsetText) ? ` ${priceOffsetText}` : '';
  if (!isClosedWithoutAction(row) && row.projectedFullYearImpact !== undefined && row.projectionMethod === 'ANNUALIZED_YTD_RUN_RATE') {
    const ytdBasis = row.impactYtd === undefined ? '' : ` from a YTD impact of ${formatUsd(row.impactYtd)}`;
    return <div className={className}>If unresolved, the current YTD run-rate projects a full-year impact of <strong>{formatUsd(row.projectedFullYearImpact)}</strong>{ytdBasis}. This is an annualized scenario, not a forecast. {assessmentEvidence}{priceOffsetNote}</div>;
  }
  if (row.actual === undefined || row.budget === undefined || row.varianceVsBudget === undefined || row.budget === 0) {
    return <div className={className}>{assessmentEvidence}{priceOffsetNote}</div>;
  }
  const deviation = (row.varianceVsBudget / Math.abs(row.budget)) * 100;
  const deviationLabel = `${deviation >= 0 ? '+' : ''}${deviation.toFixed(1)}%`;
  return <div className={className}>Actual is <strong>{formatUsd(row.actual)}</strong> against a budget of <strong>{formatUsd(row.budget)}</strong>, a <strong>{formatUsd(row.varianceVsBudget)} ({deviationLabel})</strong> deviation for {row.market}. {assessmentEvidence}{priceOffsetNote}</div>;
}

function unassignedShareText(row: AnomalyReportRow): string {
  if (row.unassignedVariance === undefined || row.varianceVsBudget === undefined || row.varianceVsBudget === 0) {
    return '';
  }
  const share = (Math.abs(row.unassignedVariance) / Math.abs(row.varianceVsBudget)) * 100;
  return `, ${share < 0.1 ? 'less than 0.1' : share.toFixed(1)}% of the MPG's ${formatUsd(row.varianceVsBudget)} variance`;
}

function severityRationale(row: AnomalyReportRow): string {
  if (row.severity === 'CRITICAL') {
    return `That share is at or above the 30% threshold, so the finding is rated ${severityDisplayLabel('CRITICAL')}.`;
  }
  if (row.severity === 'WARNING') {
    return `That share stays below the 30% threshold, so the finding is rated ${severityDisplayLabel('WARNING')}.`;
  }
  return '';
}

function DriverChips({ row, styles }: { row: AnomalyReportRow; styles: ReturnType<typeof useStyles> }): ReactElement {
  const [isExpanded, setIsExpanded] = useState(false);
  if (row.drivers.length === 0) {
    return <Caption1 className={styles.placeholderLabel}>Driver unavailable</Caption1>;
  }
  if (row.rootCause === 'MAPPING_ISSUE' && row.materialCode) {
    // A mapping issue is one SKU spread across several MPGs, the reverse of the usual MPG-parent shape, so it stays flat.
    return <div className={styles.tagRow}>
      <DriverChip level="MATERIAL" code={row.materialCode} name={row.materialName} styles={styles} />
      {row.drivers.slice(0, 5).map((driver) => <DriverChip key={`${driver.level}-${driver.rank}-${driver.code}`} level={driver.level} code={driver.code} name={driver.name} styles={styles} />)}
    </div>;
  }

  const mpgDrivers = row.drivers.filter((driver) => driver.level === 'MPG');
  const skuDrivers = row.drivers.filter((driver) => driver.level === 'MATERIAL');
  if (skuDrivers.length === 0) {
    return <div className={styles.tagRow}>{mpgDrivers.slice(0, 6).map((driver) => <DriverChip key={`${driver.level}-${driver.rank}-${driver.code}`} level={driver.level} code={driver.code} name={driver.name} styles={styles} />)}</div>;
  }

  const visibleSkuDrivers = skuDrivers.slice(0, 6);
  return <div className={styles.driverGroup}>
    <div className={styles.tagRow}>
      {mpgDrivers.slice(0, 3).map((driver) => <DriverChip key={`${driver.level}-${driver.rank}-${driver.code}`} level={driver.level} code={driver.code} name={driver.name} styles={styles} />)}
      <span
        role="button"
        tabIndex={0}
        className={styles.driverDisclosure}
        aria-expanded={isExpanded}
        aria-label={`${isExpanded ? 'Hide' : 'Show'} ${visibleSkuDrivers.length} SKU driver${visibleSkuDrivers.length === 1 ? '' : 's'}`}
        onClick={(event) => { event.stopPropagation(); setIsExpanded((expanded) => !expanded); }}
        onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); setIsExpanded((expanded) => !expanded); } }}
      >
        {isExpanded ? <ChevronDownRegular className={styles.driverDisclosureIcon} aria-hidden="true" /> : <ChevronRightRegular className={styles.driverDisclosureIcon} aria-hidden="true" />}
        {visibleSkuDrivers.length} SKU{visibleSkuDrivers.length === 1 ? '' : 's'}
      </span>
    </div>
    {isExpanded ? <div className={mergeClasses(styles.tagRow, styles.driverChildren)}>{visibleSkuDrivers.map((driver) => <DriverChip key={`${driver.level}-${driver.rank}-${driver.code}`} level={driver.level} code={driver.code} name={driver.name} styles={styles} />)}</div> : null}
  </div>;
}

function DriverChip({ level, code, name, styles }: { level: AnomalyReportDriver['level']; code: string; name: string | undefined; styles: ReturnType<typeof useStyles> }): ReactElement {
  const label = level === 'MATERIAL' ? 'SKU' : 'MPG';
  const displayName = name ?? `${label} name unavailable`;
  return <Tooltip content={`${label} code: ${code}`} relationship="description">
    <span className={mergeClasses(styles.tag, level === 'MATERIAL' && styles.skuTag)} tabIndex={0} aria-label={`${displayName}; ${label} code ${code}`}>{displayName}<span className={styles.tagCode}>· {code}</span></span>
  </Tooltip>;
}

function classificationSummary(row: AnomalyReportRow): string {
  if (row.rootCause === 'UNASSIGNED_MATERIAL') {
    return 'Major 700 postings are not assigned to a SKU.';
  }
  if (row.rootCause === 'MAPPING_ISSUE') {
    return 'One SKU is assigned to multiple MPGs.';
  }
  return userFacingNarrative(row.evidence ?? row.comments);
}

function userFacingNarrative(text: string): string {
  const terms = [
    ['ACTUAL_NO_BUDGET', 'actual costs were posted without a corresponding budget'],
    ['BUDGET_NO_ACTUAL', 'a budget was recorded without corresponding actual costs'],
    ['UNASSIGNED_MATERIAL', 'unassigned material'],
    ['MAPPING_ISSUE', 'mapping issue'],
    ['INCORRECT_LOCAL_COST', 'incorrect local cost'],
    ['INCORRECT_MARKUP', 'incorrect markup'],
    ['ONE_SIDED_POSTING', 'one-sided posting'],
    ['PRICE_COST_REVIEW', 'price and cost review'],
    ['PRICE_COST', 'price and cost'],
    ['VOLUME_DRIVEN', 'volume-driven'],
    ['MOSTLY_VOLUME', 'mostly volume-driven'],
    ['PURE_VOLUME', 'fully volume-driven'],
    ['PRICE_DRIVEN', 'price-driven'],
    ['DATA_QUALITY', 'data quality'],
    ['VOLUME', 'volume'],
    ['FX_TOPSIDE', 'FX or topside adjustment'],
    ['MATERIALITY', 'materiality'],
  ] as const;
  return terms.reduce(
    (narrative, [technicalTerm, userFacingTerm]) => narrative
      .split(`\`${technicalTerm}\``).join(userFacingTerm)
      .split(technicalTerm).join(userFacingTerm),
    text,
  );
}

function recommendedAction(row: AnomalyReportRow): string {
  if (row.rootCause === 'UNASSIGNED_MATERIAL') {
    return 'Check SAP for a potential reclassification of the unassigned posting.';
  }
  if (row.rootCause === 'MAPPING_ISSUE') {
    return 'Confirm the mapping with the designated data owner.';
  }
  if (row.rootCause === 'INCORRECT_LOCAL_COST') {
    return 'Check SAP';
  }
  if (row.rootCause === 'INCORRECT_MARKUP') {
    return 'Check GMX submission';
  }
  return row.actionSuggested;
}

function isClosedWithoutAction(row: AnomalyReportRow): boolean {
  const normalizedRootCause = row.rootCause.toUpperCase().replace(/-/g, '_');
  return ['A01', 'A02', 'A03', 'A05', 'A15'].includes(row.anomalyRule ?? '')
    || ['IMMATERIAL_NOISE', 'VOLUME_DRIVEN', 'MOSTLY_VOLUME', 'FX_OR_TOPSIDE', 'ONE_SIDED_POSTING'].includes(normalizedRootCause);
}

function formatRootCause(rootCause: string): string {
  return rootCause.toLowerCase().replace(/[_-]+/g, ' ').replace(/^./, (character) => character.toUpperCase());
}

function hasMonetaryKeyFigures(row: AnomalyReportRow): boolean {
  return row.actual !== undefined && row.budget !== undefined && row.varianceVsBudget !== undefined && (row.actual !== 0 || row.budget !== 0 || row.varianceVsBudget !== 0);
}

function UnitCostFigure({ value, styles }: { value: number; styles: ReturnType<typeof useStyles> }): ReactElement {
  return <div><div className={styles.keyFigureValue}>{value.toFixed(4)}</div><Caption1 className={styles.detailLabel}>Z4 vs GMX unit-cost delta</Caption1></div>;
}

function AnomalyLineage({ row, refreshRunId, materializationQueryId, materializationQuerySql, styles }: { row: AnomalyReportRow; refreshRunId: string | undefined; materializationQueryId: string | undefined; materializationQuerySql: string | undefined; styles: ReturnType<typeof useStyles> }): ReactElement {
  const queryReference = materializationQuerySql ?? (materializationQueryId ? `Snowflake query ID: ${materializationQueryId}` : refreshRunId ? `Published snapshot run: ${refreshRunId}` : 'No server-permitted query reference was recorded for this snapshot.');
  const entityChain = row.sourceView ? [...(VIEW_LINEAGE[row.sourceView]?.upstream.map((entity) => entity.name) ?? []), row.sourceView] : [];
  return <div className={styles.lineage}><div className={styles.lineageBody}><div className={styles.lineageGroup}><Caption1 className={styles.lineageLabel}>Snowflake entity queried</Caption1><div className={styles.tagRow}>{entityChain.length > 0 ? entityChain.map((name, index) => <Fragment key={name}>{index > 0 ? <ChevronRightRegular className={styles.lineageFlowArrow} aria-hidden="true" /> : null}<span className={styles.tag}>{name}</span></Fragment>) : <span className={styles.tag}>Published anomaly snapshot</span>}</div></div><hr className={styles.lineageDivider} /><div className={styles.lineageGroup}><Caption1 className={styles.lineageLabel}>Scope / point of view</Caption1><div className={styles.tagRow}><span className={styles.tag}>Market {row.market}</span>{row.mpg ? <span className={styles.tag}>MPG {row.mpg}</span> : null}{row.materialCode && row.materialCode !== '#' ? <span className={styles.tag}>SKU {row.materialCode}</span> : null}<span className={styles.tag}>Period AP6</span><span className={styles.tag}>YTD</span></div></div><hr className={styles.lineageDivider} /><div className={styles.queryInfo}><DatabaseRegular className={styles.queryInfoIcon} aria-hidden="true" /><Caption1 className={styles.lineageLabel}>Technical query</Caption1><span className={styles.queryCode}>{queryReference}</span>{materializationQuerySql && materializationQueryId ? <span className={styles.queryMetadata}>Snowflake query ID: {materializationQueryId}</span> : null}</div><hr className={styles.lineageDivider} /><div className={styles.reasoning}><div className={styles.reasoningHeader}><QuestionCircleRegular className={styles.reasoningIcon} aria-hidden="true" /><Caption1 className={styles.reasoningLabel}>Why this data was used</Caption1></div><div className={styles.reasoningText}>{whyDataWasUsedExplanation(row)}</div></div><hr className={styles.lineageDivider} /><div className={styles.lineageGroup}><Caption1 className={styles.lineageLabel}>How this figure was derived</Caption1><LineageFlowDiagram row={row} styles={styles} /><DerivationNarrative row={row} styles={styles} /></div></div></div>;
}

// Canonical rule codes from the governed anomaly-analysis-flow decision tree (docs/requirements/anomaly-analysis-flow.md).
type AnomalyRuleCode = 'A01' | 'A02' | 'A03' | 'A05' | 'A07' | 'A08' | 'A09' | 'A10' | 'A15';

// Technical lineage of each curated view a report row can cite as its source_view, verified against
// semantic/model_creation/create_model_views.sql, so "why this data was used" can ground its answer in
// how the view is actually built rather than restating the rule's outcome.
type LineageEntity = { name: string; kind: 'Raw table' | 'Curated view' };
const VIEW_LINEAGE: Record<string, { upstream: LineageEntity[]; composition: string }> = {
  VW_COS_MPG_VARIANCE: {
    upstream: [{ name: 'FACT_Z4', kind: 'Raw table' }, { name: 'FACT_GM', kind: 'Raw table' }],
    composition: 'full-outer-joins Z4 Major 700/600 postings with GM actual and budget at market, period, and MPG grain, then flags materiality against the governed $250K threshold',
  },
  VW_COS_THRESHOLD_CLASSIFICATION: {
    upstream: [{ name: 'VW_COS_MPG_VARIANCE', kind: 'Curated view' }],
    composition: 'classifies each MPG variance from VW_COS_MPG_VARIANCE as below or above the materiality threshold and labels the budget-performance direction',
  },
  VW_COS_ANOMALY_SIGNALS: {
    upstream: [{ name: 'VW_COS_MPG_VARIANCE', kind: 'Curated view' }],
    composition: "compares VW_COS_MPG_VARIANCE's GM variance to its Z4 full-actual variance; the gap between the two is the FX/top-side residual and its share of the GM variance",
  },
  VW_COS_VOLUME_DRIVERS: {
    upstream: [{ name: 'FACT_Z4', kind: 'Raw table' }, { name: 'VW_COS_ANOMALY_SIGNALS', kind: 'Curated view' }, { name: 'VW_COS_MPG_VARIANCE', kind: 'Curated view' }],
    composition: "prices each SKU's actual-vs-budget unit gap from FACT_Z4 into a volume impact, rolls it up to the MPG, and divides by VW_COS_MPG_VARIANCE's GM variance to classify pure/mostly/price-driven volume coverage",
  },
  VW_COS_MAPPING_ISSUES: {
    upstream: [{ name: 'FACT_Z4', kind: 'Raw table' }],
    composition: 'groups Major 700 postings from FACT_Z4 by market, period, and material, counts the distinct MPGs each material posts against, and keeps only materials mapped to more than one MPG',
  },
  VW_COS_UNASSIGNED_MATERIAL: {
    upstream: [{ name: 'FACT_Z4', kind: 'Raw table' }, { name: 'VW_COS_MPG_VARIANCE', kind: 'Curated view' }],
    composition: "sums the FACT_Z4 postings already flagged with the unassigned-material marker (#) per MPG, then divides that amount by VW_COS_MPG_VARIANCE's GM variance to size the unassigned share of the residual",
  },
  VW_COS_PRICE_COST_CHECK: {
    upstream: [{ name: 'FACT_Z4', kind: 'Raw table' }, { name: 'FACT_GMX500', kind: 'Raw table' }],
    composition: "derives each SKU's Z4 standard, markup, and statistical unit cost from actual amount over actual units, and compares it against the FACT_GMX500 budget-rate unit cost for the same SKU to flag a local-cost or markup mismatch",
  },
};

// Answers "why was this data used" by grounding the flow's rationale in how row.sourceView is actually
// built (VIEW_LINEAGE), not just restating the rule's outcome (see DerivationNarrative for that).
function whyDataWasUsedExplanation(row: AnomalyReportRow): ReactNode {
  const ruleCode = resolveAnomalyRuleCode(row);
  const source = row.sourceView ?? 'the published snapshot';
  const market = row.market;
  const composition = row.sourceView ? VIEW_LINEAGE[row.sourceView]?.composition : undefined;
  const howBuilt = composition ? <> <strong>{source}</strong> {composition}.</> : null;
  if (!ruleCode) {
    return userFacingNarrative(row.evidence ?? row.comments);
  }
  switch (ruleCode) {
    case 'A01':
      return <>The anomaly-analysis flow's first check for <strong>{market}</strong> is materiality.{howBuilt} Here the MPG's variance came in below the <strong>$250K</strong> threshold, so no further evidence was needed.</>;
    case 'A15':
      return <>Once the MPG cleared materiality, the flow needed to know whether it posted one-sided for <strong>{market}</strong>.{howBuilt} That is the only comparison the flow needs to tell a one-sided posting from a genuine two-sided variance.</>;
    case 'A02':
    case 'A03':
      return <>Because the MPG was material and two-sided, the flow turned to SKU-level volume evidence for <strong>{market}</strong>.{howBuilt} That coverage figure is what the flow uses to test whether the variance is explained by volume before looking at unassigned material, mapping, or cost.</>;
    case 'A08':
      return <>Because volume did not explain the variance, the flow drew on <strong>{source}</strong> for <strong>{market}</strong>: its postings use the unassigned material marker instead of a SKU by design, so its rows are how the flow confirms the residual is unassigned rather than something it tests independently — which is what points to reclassification in SAP.</>;
    case 'A05':
      return <>Because the material wasn't unassigned, the flow checked whether Z4 and GMX unit cost agree for <strong>{market}</strong>.{howBuilt} Ruling out a cost mismatch is what lets the residual be attributed to FX or top-side postings instead.</>;
    case 'A07':
      return <>Because statistical cost was consistent, the flow drew on <strong>{source}</strong> for <strong>{market}</strong>, which{composition ? <> {composition}</> : ' is purpose-built to flag SKUs assigned to more than one MPG'}. Its rows are how the flow confirms a mapping conflict rather than a cost issue.</>;
    case 'A09':
      return <>Because statistical cost was inconsistent, the flow compared local unit cost measures for <strong>{market}</strong>.{howBuilt} That Z4-vs-GMX unit-cost delta is the specific evidence the flow uses to confirm a local cost discrepancy. <span>{userFacingNarrative(row.evidence ?? row.comments)}</span></>;
    case 'A10':
      return <>Because local cost was confirmed correct, the flow compared markup unit cost measures for <strong>{market}</strong>.{howBuilt} That Z4-vs-GMX unit-cost delta is the specific evidence the flow uses to confirm a markup discrepancy. <span>{userFacingNarrative(row.evidence ?? row.comments)}</span></>;
    default:
      return userFacingNarrative(row.evidence ?? row.comments);
  }
}

const ROOT_CAUSE_TO_RULE: Record<string, AnomalyRuleCode> = {
  IMMATERIAL_NOISE: 'A01',
  VOLUME_DRIVEN: 'A02',
  PURE_VOLUME: 'A02',
  PURELY_VOLUME_DRIVEN: 'A02',
  MOSTLY_VOLUME: 'A03',
  FX_OR_TOPSIDE: 'A05',
  MAPPING_ISSUE: 'A07',
  UNASSIGNED_MATERIAL: 'A08',
  INCORRECT_LOCAL_COST: 'A09',
  INCORRECT_MARKUP: 'A10',
  ONE_SIDED_POSTING: 'A15',
};

// Closure state and recommended-action text per the governed outcome/presentation matrix.
const RULE_STATUS: Record<AnomalyRuleCode, { open: boolean; action: string }> = {
  A01: { open: false, action: 'No action' },
  A02: { open: false, action: 'No action' },
  A03: { open: false, action: 'No action' },
  A05: { open: false, action: 'No action' },
  A15: { open: false, action: 'No action' },
  A07: { open: true, action: 'Confirm mapping' },
  A08: { open: true, action: 'Check SAP' },
  A09: { open: true, action: 'Check SAP' },
  A10: { open: true, action: 'Check GMX' },
};

function resolveAnomalyRuleCode(row: AnomalyReportRow): AnomalyRuleCode | undefined {
  if (row.anomalyRule && row.anomalyRule in RULE_STATUS) {
    return row.anomalyRule as AnomalyRuleCode;
  }
  return ROOT_CAUSE_TO_RULE[row.rootCause.toUpperCase().replace(/-/g, '_')];
}

// The materiality gate is evaluated on the row's own variance, so it is shown with its real figure rather than a fixed label.
function materialityNodeValue(row: AnomalyReportRow, ruleCode: AnomalyRuleCode): string {
  const magnitude = row.varianceVsBudget !== undefined ? Math.abs(row.varianceVsBudget)
    : row.impactYtd !== undefined ? Math.abs(row.impactYtd)
    : row.costDelta !== undefined ? Math.abs(row.costDelta)
    : undefined;
  const comparator = ruleCode === 'A01' ? '<' : '\u2265';
  return magnitude === undefined ? `${comparator} $250K` : `${formatUsd(magnitude)} ${comparator} $250K`;
}

// Distinguishes which side of the posting is missing instead of a bare "Yes".
function onesidedNodeValue(row: AnomalyReportRow): string {
  if (row.budget === 0 && row.actual) {
    return 'Actual, no budget';
  }
  if (row.actual === 0 && row.budget) {
    return 'Budget, no actual';
  }
  return 'Yes';
}

function unassignedNodeValue(row: AnomalyReportRow): string {
  return row.unassignedVariance !== undefined ? `${formatUsd(Math.abs(row.unassignedVariance))} unassigned` : 'Yes';
}

function decisionPathNodes(row: AnomalyReportRow): Array<{ label: string; value: string }> {
  const ruleCode = resolveAnomalyRuleCode(row);
  if (!ruleCode) {
    // No governed rule matched: fall back to a single status node rather than guessing a path.
    return [{ label: 'Status', value: formatRootCause(row.rootCause) }];
  }
  const status = RULE_STATUS[ruleCode];
  const statusNode = { label: 'Status', value: `${status.open ? 'Open' : 'Closed'} \u00b7 ${status.action}` };
  const materialityNode = { label: 'Materiality', value: materialityNodeValue(row, ruleCode) };
  if (ruleCode === 'A01') {
    return [materialityNode, statusNode];
  }
  const onesidedNode = { label: 'One-sided posting', value: ruleCode === 'A15' ? onesidedNodeValue(row) : 'No' };
  if (ruleCode === 'A15') {
    return [materialityNode, onesidedNode, statusNode];
  }
  if (ruleCode === 'A02' || ruleCode === 'A03') {
    const volumeNode = { label: 'Volume classification', value: ruleCode === 'A02' ? 'Purely volume driven' : 'Mostly volume' };
    return [materialityNode, onesidedNode, volumeNode, statusNode];
  }
  const volumeNode = { label: 'Volume classification', value: 'Not volume driven' };
  if (ruleCode === 'A08') {
    return [materialityNode, onesidedNode, volumeNode, { label: 'Unassigned material', value: unassignedNodeValue(row) }, statusNode];
  }
  const unassignedNode = { label: 'Unassigned material', value: 'No' };
  if (ruleCode === 'A05' || ruleCode === 'A07') {
    return [materialityNode, onesidedNode, volumeNode, unassignedNode, { label: 'Statistical cost', value: 'Consistent' }, statusNode];
  }
  const costNode = { label: 'Statistical cost', value: 'Inconsistent' };
  if (ruleCode === 'A09') {
    return [materialityNode, onesidedNode, volumeNode, unassignedNode, costNode, statusNode];
  }
  // A10: incorrect markup, only reached once local cost is confirmed correct.
  return [materialityNode, onesidedNode, volumeNode, unassignedNode, costNode, { label: 'Local cost', value: 'Correct' }, statusNode];
}

function LineageFlowDiagram({ row, styles }: { row: AnomalyReportRow; styles: ReturnType<typeof useStyles> }): ReactElement {
  const nodes = decisionPathNodes(row);
  return <div className={styles.lineageFlow} role="img" aria-label={`Decision path: ${nodes.map((node) => `${node.label} ${node.value}`).join(', then ')}`}>
    {nodes.map((node, index) => {
      const isTerminal = index === nodes.length - 1;
      return <Fragment key={node.label}>
        {index > 0 ? <ChevronRightRegular className={styles.lineageFlowArrow} aria-hidden="true" /> : null}
        <div className={mergeClasses(styles.lineageFlowNode, isTerminal && styles.lineageFlowNodeTerminal)}>
          <Caption1 className={mergeClasses(styles.lineageFlowNodeLabel, isTerminal && styles.lineageFlowNodeLabelTerminal)}>{node.label}</Caption1>
          <span className={mergeClasses(styles.lineageFlowNodeValue, isTerminal && styles.lineageFlowNodeValueTerminal)}>{node.value}</span>
        </div>
      </Fragment>;
    })}
  </div>;
}

// Narrates the same sequence of checks as decisionPathNodes, so the reader sees how the row arrived at this snapshot view, not just a restatement of the final label.
function DerivationNarrative({ row, styles }: { row: AnomalyReportRow; styles: ReturnType<typeof useStyles> }): ReactElement {
  const ruleCode = resolveAnomalyRuleCode(row);
  const source = row.sourceView ?? 'the published snapshot';
  if (!ruleCode) {
    return <div className={styles.lineageText}>This outcome is derived from <strong>{source}</strong> for <strong>{row.market}</strong>.</div>;
  }
  const magnitude = row.varianceVsBudget !== undefined ? Math.abs(row.varianceVsBudget) : row.impactYtd !== undefined ? Math.abs(row.impactYtd) : undefined;
  const steps: ReactNode[] = [];

  steps.push(<>The MPG's Actual-vs-Budget variance{magnitude !== undefined ? <> of <strong>{formatUsd(magnitude)}</strong></> : null} in <strong>{source}</strong> was checked against the <strong>$250K</strong> materiality threshold{ruleCode === 'A01' ? <> and came in below it, so it is reported as below-threshold noise rather than a material anomaly</> : <> and met it, so the row moved into the checks below</>}.</>);

  if (ruleCode !== 'A01') {
    if (ruleCode === 'A15') {
      const posting = onesidedNodeValue(row);
      steps.push(<>The MPG was checked for a one-sided posting and found to have {posting === 'Actual, no budget' ? <>an actual of <strong>{formatUsd(row.actual ?? 0)}</strong> with no corresponding budget line</> : posting === 'Budget, no actual' ? <>a budget of <strong>{formatUsd(row.budget ?? 0)}</strong> with no corresponding actual line</> : 'a one-sided posting'}, which is a closed, self-explanatory outcome, so no further checks were needed.</>);
    } else {
      steps.push(<>The MPG was checked for a one-sided posting (actual with no budget, or budget with no actual) and found to be two-sided, so a volume check ran next.</>);
      if (ruleCode === 'A02' || ruleCode === 'A03') {
        steps.push(<>SKU-level volume coverage was calculated against the variance and came in {ruleCode === 'A02' ? 'at 100% or more, so the variance is fully explained by volume' : 'between 80% and 100%, so most of the variance is explained by volume, with the remainder reflecting a price offset'}, which closes the analysis.</>);
      } else {
        steps.push(<>SKU-level volume coverage was calculated against the variance and came in below the volume-driven range, so the unassigned-material check ran next.</>);
        if (ruleCode === 'A08') {
          const shareText = row.unassignedVariance !== undefined && row.varianceVsBudget ? <> ({(Math.abs(row.unassignedVariance) / Math.abs(row.varianceVsBudget) * 100).toFixed(1)}% of the MPG's variance)</> : null;
          steps.push(<>The MPG's postings in <strong>{source}</strong> were checked against the unassigned material marker and found to carry {row.unassignedVariance !== undefined ? <strong>{formatUsd(Math.abs(row.unassignedVariance))}</strong> : 'a variance'} against that marker instead of a valid SKU{shareText}, which closes the analysis: the amount cannot be attributed to a product until it is reclassified.</>);
        } else {
          steps.push(<>The MPG's postings were checked against the unassigned material marker and found to use valid SKUs throughout, so a statistical-cost check ran next.</>);
          if (ruleCode === 'A05' || ruleCode === 'A07') {
            steps.push(<>Statistical cost was checked across the SKU's Z4 and GMX unit cost measures and found to be consistent, ruling out a cost issue.</>);
            if (ruleCode === 'A05') {
              steps.push(<>With cost ruled out, the residual{row.varianceVsBudget !== undefined ? <> of <strong>{formatUsd(row.varianceVsBudget)}</strong></> : null} is attributed to FX or top-side postings rather than a SKU-level cost or mapping issue.</>);
            } else {
              const mappedMpgs = row.drivers.slice(0, 3).map((driver) => driver.name ?? driver.code).join(', ');
              steps.push(<>Instead, the material <strong>{row.materialName ?? row.materialCode ?? row.market}</strong> was found mapped to more than one MPG{mappedMpgs ? <> ({mappedMpgs})</> : null}, so its actual and budget cannot be reliably attributed to a single MPG until the mapping is confirmed with the data owner.</>);
            }
          } else {
            steps.push(<>Statistical cost was checked across the SKU's Z4 and GMX unit cost measures and found to be inconsistent, so a cost-issue check ran next.</>);
            if (ruleCode === 'A09') {
              steps.push(<>The Z4 Standard Unit Cost (Local) was compared to the GMX Total Local Unit Cost and found to differ{row.varianceVsBudget !== undefined ? <>, producing a variance of <strong>{formatUsd(row.varianceVsBudget)}</strong></> : null}, confirming local cost as the source of the inconsistency.</>);
            } else {
              steps.push(<>Local cost was confirmed correct, so the Z4 Markup Unit Cost (MUP) was compared to the GMX Markup Unit Cost and found to differ{row.varianceVsBudget !== undefined ? <>, producing a variance of <strong>{formatUsd(row.varianceVsBudget)}</strong></> : null}, attributing the inconsistency to markup rather than local cost.</>);
            }
          }
        }
      }
    }
  }

  return <ol className={styles.narrativeSteps}>{steps.map((step, index) => <li key={index} className={styles.narrativeStep}>{step}</li>)}</ol>;
}

function conversationForChatHistory(
  chatHistory: ChatTurn[],
  submittedQuestion: string,
  agentAnswer: ChatAgentAnswer | null,
): ChatConversationMessage[] {
  const completedTurns = agentAnswer && submittedQuestion
    ? [...chatHistory, { question: submittedQuestion, answer: agentAnswer }]
    : chatHistory;
  return completedTurns.slice(-10).flatMap((turn) => [
    { role: 'user' as const, message: turn.question },
    { role: 'assistant' as const, message: toPlainConversationText(turn.answer.summary) },
  ]);
}

export function toPlainConversationText(summary: string): string {
  return summary
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[|*_`#]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 4_000);
}

function isMostlyVolume(row: AnomalyReportRow): boolean {
  return row.anomalyRule === 'A03' || row.rootCause.toUpperCase().replace(/-/g, '_') === 'MOSTLY_VOLUME';
}