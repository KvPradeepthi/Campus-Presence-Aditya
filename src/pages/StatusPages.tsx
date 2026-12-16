import { Link } from 'react-router';
import { ShieldAlert, Compass } from 'lucide-react';
import { EmptyState, Button } from '@/components/ui';

export function Unauthorized() {
  return <EmptyState icon={<ShieldAlert className="h-6 w-6" />} title="You don't have access to this page" description="This area is limited to authorised roles. If you believe this is a mistake, contact the Campus Presence administrator." action={<Link to="/dashboard"><Button variant="secondary">Back to dashboard</Button></Link>} />;
}

export function NotFound() {
  return (
    <div className="mx-auto max-w-xl px-4 py-20">
      <EmptyState icon={<Compass className="h-6 w-6" />} title="Page not found" description="The page you're looking for doesn't exist or has moved." action={<Link to="/"><Button>Go home</Button></Link>} />
    </div>
  );
}

