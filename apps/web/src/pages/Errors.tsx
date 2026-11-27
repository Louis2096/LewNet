import { Lock, SearchX } from 'lucide-react';
import { ButtonLink } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/Misc';
import { t } from '@/i18n';

export function NotFoundPage() {
  return (
    <EmptyState
      icon={<SearchX className="size-6" />}
      title={t('Seite nicht gefunden')}
      description={t('Die angeforderte Seite existiert nicht oder das Modul ist deaktiviert.')}
      action={<ButtonLink to="/">{t('Zum Dashboard')}</ButtonLink>}
    />
  );
}

export function ForbiddenPage() {
  return (
    <EmptyState
      icon={<Lock className="size-6" />}
      title={t('Kein Zugriff')}
      description={t('Ihnen fehlt die Berechtigung für diesen Bereich. Wenden Sie sich an einen Administrator.')}
      action={<ButtonLink to="/">{t('Zum Dashboard')}</ButtonLink>}
    />
  );
}
