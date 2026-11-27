import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, IconButton } from '@/components/ui/Button';
import { Card, EmptyState, PageHeader, Pagination, Spinner, Tabs } from '@/components/ui/Misc';
import { t } from '@/i18n';
import { api, type Page } from '@/lib/api';
import { fmtRelative } from '@/lib/format';
import { cn } from '@/lib/utils';

interface Notification {
  id: number;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  read_at: string | null;
  created_at: string;
}

export default function NotificationsPage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'all' | 'unread'>('unread');
  const [page, setPage] = useState(1);
  const { data, isLoading } = useQuery({
    queryKey: ['notifications', tab, page],
    queryFn: () => api.get<Page<Notification> & { unreadCount: number }>('/api/notifications', { unread: tab === 'unread' ? 1 : undefined, page, pageSize: 20 }),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['notifications'] });
  const readAll = useMutation({ mutationFn: () => api.post('/api/notifications/read-all'), onSuccess: refresh });
  const markRead = (id: number) => api.post(`/api/notifications/${id}/read`).then(refresh);
  const remove = (id: number) => api.delete(`/api/notifications/${id}`).then(refresh);
  return (
    <div>
      <PageHeader
        title={t('Benachrichtigungen')}
        subtitle={t('Erinnerungen an Lizenzabläufe, Kündigungsfristen und Garantien')}
        actions={
          <Button icon={<CheckCheck className="size-4" />} onClick={() => readAll.mutate()} loading={readAll.isPending} disabled={!data?.unreadCount}>
            {t('Alle als gelesen markieren')}
          </Button>
        }
      />
      <Tabs
        value={tab}
        onChange={(v) => {
          setTab(v);
          setPage(1);
        }}
        tabs={[
          { id: 'unread', label: t('Ungelesen'), count: data?.unreadCount },
          { id: 'all', label: t('Alle') },
        ]}
      />
      <Card padded={false}>
        {isLoading ? (
          <div className="p-8">
            <Spinner className="mx-auto" />
          </div>
        ) : !data?.items.length ? (
          <EmptyState icon={<Bell className="size-6" />} title={tab === 'unread' ? t('Keine ungelesenen Benachrichtigungen') : t('Keine Benachrichtigungen')} />
        ) : (
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {data.items.map((n) => (
              <li key={n.id} className={cn('flex items-start gap-3 px-5 py-3', !n.read_at && 'bg-accent-50/40 dark:bg-accent-900/10')}>
                <span className={cn('mt-2 size-2 shrink-0 rounded-full', n.read_at ? 'bg-transparent' : 'bg-accent-500')} />
                <div className="min-w-0 flex-1">
                  {n.link ? (
                    <Link to={n.link} onClick={() => !n.read_at && void markRead(n.id)} className="font-medium text-zinc-900 hover:text-accent-600 dark:text-zinc-100">
                      {n.title}
                    </Link>
                  ) : (
                    <div className="font-medium">{n.title}</div>
                  )}
                  {n.body && <p className="mt-0.5 text-sm text-zinc-600 dark:text-zinc-400">{n.body}</p>}
                  <div className="mt-1 text-xs text-zinc-400">{fmtRelative(n.created_at)}</div>
                </div>
                {!n.read_at && (
                  <IconButton label={t('Als gelesen markieren')} onClick={() => void markRead(n.id)}>
                    <CheckCheck className="size-4" />
                  </IconButton>
                )}
                <IconButton label={t('Löschen')} onClick={() => void remove(n.id)}>
                  <Trash2 className="size-4" />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
        {data && data.total > data.pageSize && <Pagination page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      </Card>
    </div>
  );
}
