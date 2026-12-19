export const WHATSAPP_DISPLAY_NUMBER = '07701056497';
export const WHATSAPP_E164_NUMBER = '9647701056497';

export type SubscriptionPlanId =
  | '1_day'
  | '1_month'
  | '3_months'
  | '6_months'
  | '1_year'
  | 'custom'
  | 'unlimited';

export const SUBSCRIPTION_PLAN_LABELS: Record<SubscriptionPlanId, string> = {
  '1_day': '١ ڕۆژ',
  '1_month': '١ مانگ',
  '3_months': '٣ مانگ',
  '6_months': '٦ مانگ',
  '1_year': '١ ساڵ',
  custom: 'کاتی تایبەت',
  unlimited: 'بێ سنوور',
};

export const REQUESTABLE_PLANS: SubscriptionPlanId[] = [
  '1_day',
  '1_month',
  '3_months',
  '6_months',
  '1_year',
];

export function buildWhatsAppSubscribeUrl(deviceId?: string, plan?: SubscriptionPlanId): string {
  const lines = ['سڵاو، دەمەوێت اشتراکی IBO iptv بکەم.'];
  if (plan && SUBSCRIPTION_PLAN_LABELS[plan]) {
    lines.push(`ماوەی داواکراو: ${SUBSCRIPTION_PLAN_LABELS[plan]}`);
  }
  if (deviceId) {
    lines.push(`کۆدی ئامێرەکەم: ${deviceId}`);
  }
  return `https://wa.me/${WHATSAPP_E164_NUMBER}?text=${encodeURIComponent(lines.join('\n'))}`;
}

export function buildWhatsAppShareUrl(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}
