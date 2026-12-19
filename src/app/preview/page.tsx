import Sample from "@/components/close/Sample";
import { istDate } from "@/lib/format";

export default function PreviewPage() {
  return (
    <Sample
      today={istDate()}
      offline={!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY}
    />
  );
}
