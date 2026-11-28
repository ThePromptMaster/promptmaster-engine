'use client';

import { useParams } from 'next/navigation';

import { ReviewPage } from '@/components/review/review-page';

export default function Review() {
  const { token } = useParams<{ token: string }>();
  return <ReviewPage token={decodeURIComponent(token ?? '')} />;
}
