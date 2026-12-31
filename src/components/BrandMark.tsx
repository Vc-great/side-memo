import { t } from '@/i18n';
import brandLogoUrl from '../../assets/brand/sidememo-logo.svg';

interface BrandMarkProps {
  size?: number;
}

export function BrandMark({ size = 24 }: BrandMarkProps) {
  return (
    <img
      src={brandLogoUrl}
      width={size}
      height={size}
      alt={t('sidepanel.brandAlt')}
      draggable={false}
      style={{ display: 'block', flexShrink: 0 }}
    />
  );
}
