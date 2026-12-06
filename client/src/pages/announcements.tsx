import { CheckCheck, Megaphone, Pin } from 'lucide-react';
import { useAuth, useFormat } from '../contexts/auth';
import { useApi } from '../lib/api';
import type { Announcement } from '../lib/types';
import { ActionDialog, ConfirmAction } from '../components/forms';
import { Badge } from '../components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { Avatar, EmptyState, PageHeader, QueryState } from '../components/shared';

export function AnnouncementsPage() {
  const { user } = useAuth();
  const fmt = useFormat();
  const management = user?.role !== 'EMPLOYEE';
  const query = useApi<Announcement[]>('/announcements');
  return (
    <>
      <PageHeader
        eyebrow="STAY IN THE LOOP"
        title="Announcements"
        description="Station updates, shared priorities, and a team on the same page."
        actions={
          management && (
            <ActionDialog
              title="Post announcement"
              endpoint="/announcements"
              fields={[
                { name: 'title', label: 'Announcement title', required: true },
                {
                  name: 'targetRole',
                  label: 'Audience',
                  type: 'select',
                  options: [
                    { value: 'EMPLOYEE', label: 'Employees' },
                    { value: 'MANAGER', label: 'Managers' },
                    { value: 'OWNER', label: 'Owners' },
                  ],
                  hint: 'Leave blank to reach the whole station.',
                },
                {
                  name: 'message',
                  label: 'Message',
                  type: 'textarea',
                  required: true,
                  minLength: 5,
                },
                {
                  name: 'important',
                  label: 'Mark as important — acknowledgement requested',
                  type: 'checkbox',
                },
              ]}
            />
          )
        }
      />
      <QueryState
        pending={query.isPending}
        error={query.error}
        retry={() => {
          void query.refetch();
        }}
      >
        {query.data?.length ? (
          <div className="announcement-list">
            {query.data.map((announcement) => (
              <Card
                key={announcement.id}
                className={`announcement-card ${announcement.important ? 'announcement-important' : ''}`}
              >
                <CardHeader>
                  <div className="announcement-title">
                    <span className="announcement-icon">
                      {announcement.important ? <Pin size={18} /> : <Megaphone size={18} />}
                    </span>
                    <div>
                      <CardTitle>{announcement.title}</CardTitle>
                      <p className="muted small">{fmt.dateTime(announcement.createdAt)}</p>
                    </div>
                  </div>
                  {announcement.important && <Badge tone="amber">Important</Badge>}
                </CardHeader>
                <CardContent>
                  <p className="announcement-message">{announcement.message}</p>
                  <div className="announcement-footer">
                    <div className="announcement-author">
                      <Avatar
                        name={announcement.author?.fullName || 'Station management'}
                        size="sm"
                      />
                      <span>{announcement.author?.fullName || 'Station management'}</span>
                    </div>
                    {announcement.acknowledged ? (
                      <span className="acknowledged">
                        <CheckCheck size={16} />
                        Acknowledged
                      </span>
                    ) : (
                      <ConfirmAction
                        endpoint={`/announcements/${announcement.id}/acknowledge`}
                        title="Acknowledge announcement"
                        description="Confirm that you have read and understood this station update."
                        label="I’ve read this"
                        variant="outline"
                      />
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : (
          <Card>
            <EmptyState
              title="You’re up to date"
              description="Station announcements and important updates will appear here."
            />
          </Card>
        )}
      </QueryState>
    </>
  );
}
