import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

interface Props {
  title: string;
  icon: ReactNode;
  subtitle?: string;
  base: string;
  sections: Record<string, string>;
  active: string;
  children: ReactNode;
}

export function SectionLayout({ title, icon, subtitle, base, sections, active, children }: Props) {
  return <div className="section-layout">
    <div className="section-rail">
      <nav className="section-nav" aria-label={title}>
        <div className="section-identity">
          <span className="section-icon">{icon}</span>
          <div className="ellipsis"><strong>{title}</strong>{subtitle && <div>{subtitle}</div>}</div>
        </div>
        {Object.entries(sections).map(([key, label], index) => (
          <Link key={key} to={index === 0 ? base : base + '/' + key} aria-current={active === key ? 'page' : undefined}>{label}</Link>
        ))}
      </nav>
    </div>
    <div className="section-content">{children}</div>
  </div>;
}
