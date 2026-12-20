import type { ReactNode } from "react";
import Image from "next/image";

export default function AuthLayout({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return (
    <div className="duesk-auth">
      <section className="duesk-cover" aria-label="Duesk by Oddlambda">
        <Image
          src="/brand/duesk-by-oddlambda-plum-bg.svg"
          width={151}
          height={50}
          alt="Duesk by Oddlambda"
          priority
        />
        <div>
          <p>Practice management</p>
          <h2>
            What’s due.
            <br />
            <span>Who’s on it.</span>
          </h2>
        </div>
        <Image className="duesk-tabs" src="/brand/duesk-tabs.svg" width={654} height={330} alt="" />
      </section>
      <main>
        <div>
          <Image
            className="mb-10 lg:hidden"
            src="/brand/duesk-by-oddlambda-ink.svg"
            width={133}
            height={44}
            alt="Duesk by Oddlambda"
            priority
          />
          <h1 className="text-3xl font-semibold tracking-tight text-navy">{title}</h1>
          {subtitle && <p className="mt-2 text-sm text-text-muted">{subtitle}</p>}
          <div className="mt-8">{children}</div>
        </div>
      </main>
    </div>
  );
}
