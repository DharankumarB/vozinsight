import { useEffect, useRef } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  BrainCircuit,
  Database,
  Globe,
  Layers3,
  LayoutDashboard,
  Lightbulb,
  MessageSquareText,
  Palette,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { Link } from 'react-router-dom';

const features = [
  {
    icon: BarChart3,
    title: 'Smart Data Analysis',
    description: 'Automatically analyze uploaded datasets and understand their structure.',
  },
  {
    icon: LayoutDashboard,
    title: 'Interactive Dashboards',
    description: 'Transform raw datasets into meaningful visualizations and KPI dashboards.',
  },
  {
    icon: Sparkles,
    title: 'AI-Powered Insights',
    description: 'Discover patterns, trends, unusual values and useful information in your data.',
  },
  {
    icon: MessageSquareText,
    title: 'Natural Language Analytics',
    description: 'Ask supported questions about your dataset in simple, everyday language.',
  },
  {
    icon: ShieldCheck,
    title: 'Transparent Results',
    description: 'See how analytical answers are calculated, with methods you can verify.',
  },
  {
    icon: Database,
    title: 'Data Management',
    description: 'Organize datasets, review their profiles and export analytical reports.',
  },
];

const focusAreas = [
  { icon: BrainCircuit, name: 'Artificial Intelligence & Machine Learning' },
  { icon: Layers3, name: 'SaaS Product Development' },
  { icon: Palette, name: 'Creative & Graphic Design' },
  { icon: Globe, name: 'Web Experiences & Digital Solutions' },
  { icon: Lightbulb, name: 'Emerging Technologies & Innovation' },
];

export default function About() {
  const pageRef = useRef(null);

  useEffect(() => {
    const page = pageRef.current;
    if (!page) return undefined;

    document.documentElement.classList.add('about-page-active');
    const reduceMotion = window.matchMedia
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion || typeof window.IntersectionObserver !== 'function') {
      return () => document.documentElement.classList.remove('about-page-active');
    }

    const sections = [...page.querySelectorAll('[data-reveal]')];
    if (sections.length === 0) {
      return () => document.documentElement.classList.remove('about-page-active');
    }

    page.classList.add('about-page--reveal-ready');
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target);
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -32px 0px' });

    sections.forEach((section) => observer.observe(section));
    return () => {
      observer.disconnect();
      page.classList.remove('about-page--reveal-ready');
      document.documentElement.classList.remove('about-page-active');
    };
  }, []);

  return (
    <div className="about-page" ref={pageRef}>
      <header className="about-hero">
        <div className="about-hero-glow" aria-hidden="true" />
        <div className="about-hero-copy">
          <div className="about-eyebrow"><span /> ABOUT VOZINSIGHT</div>
          <h1 id="about-page-title">Turn Your Data <span>Into Decisions.</span></h1>
          <p className="about-hero-description">
            An AI-powered data analytics platform designed to make data understanding simpler,
            smarter and more accessible.
          </p>
          <p className="about-hero-supporting">
            Transform raw datasets into meaningful insights, interactive dashboards and confident
            decisions.
          </p>
          <div className="about-hero-actions">
            <Link className="about-button about-button-primary" to="/">
              Explore VozInsight <ArrowRight size={17} aria-hidden="true" />
            </Link>
            <a className="about-button about-button-secondary" href="#about-story">
              Discover our story
            </a>
          </div>
          <p className="about-hero-byline">
            Built by <strong>VozLook Studios</strong>
            <span aria-hidden="true">·</span>
            AI × DESIGN × INNOVATION
          </p>
        </div>
        <div className="about-hero-visual" aria-hidden="true">
          <div className="about-hero-ring about-hero-ring-outer" />
          <div className="about-hero-ring about-hero-ring-inner" />
          <div className="about-hero-logo">
            <img src="/vozinsight-logo.png" alt="" />
          </div>
          <span className="about-hero-node about-hero-node-one" />
          <span className="about-hero-node about-hero-node-two" />
          <span className="about-hero-node about-hero-node-three" />
        </div>
        <a className="about-scroll-cue" href="#about-story">
          <span>SCROLL TO EXPLORE</span>
          <span className="about-scroll-line" />
        </a>
      </header>

      <section className="about-story about-section" id="about-story" data-reveal aria-labelledby="about-story-title">
        <div className="about-section-label">01 / OUR STORY</div>
        <div className="about-story-content">
          <h2 id="about-story-title">Making Data Intelligence <span>Accessible.</span></h2>
          <div className="about-story-copy">
            <p>
              VozInsight was built around a simple belief: valuable insights shouldn&apos;t be hidden
              behind complex spreadsheets, technical expertise or hours of manual analysis.
            </p>
            <p>
              We aim to simplify the entire data analytics experience by bringing data exploration,
              visualization and intelligent questioning into one unified platform.
            </p>
            <p>
              From raw datasets to meaningful discoveries, VozInsight helps users understand their
              data and make more informed decisions.
            </p>
          </div>
        </div>
      </section>

      <section className="about-capabilities about-section" id="about-capabilities" data-reveal aria-labelledby="about-capabilities-title">
        <div className="about-section-heading">
          <div>
            <div className="about-section-label">02 / WHAT WE DO</div>
            <h2 id="about-capabilities-title">Everything You Need to <span>Understand Your Data.</span></h2>
          </div>
          <p>One connected workspace, from the first upload to a clear, shareable report.</p>
        </div>
        <div className="about-feature-grid">
          {features.map(({ icon: Icon, title, description }, index) => (
            <article className="about-feature-card" key={title}>
              <div className="about-feature-card-top">
                <span className="about-feature-icon"><Icon size={21} strokeWidth={1.7} aria-hidden="true" /></span>
                <span className="about-feature-index">0{index + 1}</span>
              </div>
              <h3>{title}</h3>
              <p>{description}</p>
              <ArrowUpRight className="about-feature-arrow" size={17} aria-hidden="true" />
            </article>
          ))}
        </div>
      </section>

      <section className="about-purpose about-section" data-reveal aria-label="Our vision and mission">
        <article className="about-purpose-card about-vision">
          <div className="about-section-label">03 / OUR VISION</div>
          <h2>Our Vision</h2>
          <p>
            To make intelligent data analytics accessible to everyone, regardless of their
            technical background, and empower businesses to make better decisions through the
            power of AI.
          </p>
          <Sparkles className="about-purpose-mark" size={25} strokeWidth={1.4} aria-hidden="true" />
        </article>
        <article className="about-purpose-card about-mission">
          <div className="about-section-label">04 / OUR MISSION</div>
          <h2>Our Mission</h2>
          <p>
            To eliminate the complexity of traditional data analysis by combining artificial
            intelligence, automation and intuitive design into one unified platform.
          </p>
          <BarChart3 className="about-purpose-mark" size={25} strokeWidth={1.4} aria-hidden="true" />
        </article>
      </section>

      <section className="about-perspective about-section" data-reveal aria-labelledby="about-perspective-title">
        <div className="about-perspective-copy">
          <div className="about-section-label">05 / WHY VOZINSIGHT?</div>
          <h2 id="about-perspective-title">More Than Data.{' '}<br /><span>A Clearer Perspective.</span></h2>
          <p>
            Because data is more than numbers. It&apos;s an opportunity to understand, discover and
            grow.
          </p>
          <p>
            We bring analytics, intelligence and simplicity together in one platform, helping
            users move beyond raw data and focus on what truly matters: making smarter decisions.
          </p>
        </div>
        <div className="about-data-visual" role="img" aria-label="An abstract illustration of raw data becoming patterns and insights">
          <div className="about-data-orbit about-data-orbit-one" />
          <div className="about-data-orbit about-data-orbit-two" />
          <div className="about-data-core"><img src="/vozinsight-logo.png" alt="" /></div>
          <span className="about-data-point about-data-point-one" />
          <span className="about-data-point about-data-point-two" />
          <span className="about-data-point about-data-point-three" />
          <div className="about-data-label about-data-label-one"><i /> RAW DATA</div>
          <div className="about-data-label about-data-label-two"><i /> PATTERNS</div>
          <div className="about-data-label about-data-label-three"><i /> INSIGHTS</div>
        </div>
      </section>

      <section className="about-studios about-section" data-reveal aria-labelledby="about-studios-title">
        <div className="about-studios-header">
          <div className="about-studios-logo">
            <img src="/vozlook-studios-logo.png" alt="VozLook Studios" />
          </div>
          <div className="about-studios-brand">
            <div className="about-section-label">06 / BUILT BY</div>
            <p className="about-studios-name">VOZLOOK STUDIOS</p>
            <p className="about-studios-discipline">AI <span>×</span> DESIGN <span>×</span> INNOVATION</p>
          </div>
        </div>
        <div className="about-studios-content">
          <div>
            <h2 id="about-studios-title">Building Technology <span>That Creates Impact.</span></h2>
            <p>
              VozInsight is proudly developed under VozLook Studios, an innovation-driven
              technology brand focused on building meaningful digital products through Artificial
              Intelligence, Design and Innovation.
            </p>
            <p>
              At VozLook Studios, we don&apos;t just build technology. We build products that aim to
              solve real-world problems, simplify experiences and create meaningful impact.
            </p>
          </div>
          <div className="about-studios-tagline">
            <span>OUR BRAND PROMISE</span>
            <p>Imagine. Design.<br /><strong>Build. Impact.</strong></p>
          </div>
        </div>
        <div className="about-focus">
          <div className="about-section-label">OUR FOCUS AREAS</div>
          <ul>
            {focusAreas.map(({ icon: Icon, name }) => (
              <li key={name}>
                <Icon size={18} strokeWidth={1.7} aria-hidden="true" />
                <span>{name}</span>
                <ArrowUpRight size={15} aria-hidden="true" />
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="about-philosophy about-section" data-reveal aria-labelledby="about-philosophy-title">
        <div className="about-philosophy-glow" aria-hidden="true" />
        <div className="about-section-label">07 / OUR PHILOSOPHY</div>
        <Lightbulb className="about-philosophy-icon" size={27} strokeWidth={1.5} aria-hidden="true" />
        <h2 id="about-philosophy-title">
          Don&apos;t just build projects to show what you can create.
          <span> Build products that show what you can change.</span>
        </h2>
        <p>Imagine. Design. Build. Impact.</p>
      </section>

      <section className="about-closing about-section" data-reveal aria-labelledby="about-closing-title">
        <div className="about-closing-glow" aria-hidden="true" />
        <div className="about-section-label">YOUR NEXT DISCOVERY STARTS HERE</div>
        <h2 id="about-closing-title">Your Data Has <span>More to Tell.</span></h2>
        <p>Start exploring your data and discover the intelligence hidden within it.</p>
        <div className="about-closing-actions">
          <Link className="about-button about-button-primary" to="/">
            Explore VozInsight <ArrowRight size={17} aria-hidden="true" />
          </Link>
          <Link className="about-button about-button-secondary" to="/">Back to Home</Link>
        </div>
      </section>

      <footer className="about-footer">
        <div className="about-footer-product">
          <Link className="about-footer-logo" to="/" aria-label="VozInsight home">
            <img src="/vozinsight-logo.png" alt="" />
            <span><strong>VozInsight</strong><small>AI-Powered Data Analytics</small></span>
          </Link>
          <p>Built with innovation by <strong>VozLook Studios.</strong></p>
        </div>
        <div className="about-footer-brand">
          <img src="/vozlook-studios-logo.png" alt="" />
          <span>AI × DESIGN × INNOVATION</span>
          <strong>Imagine. Design. Build. Impact.</strong>
        </div>
        <small>© 2026 VozLook Studios. All Rights Reserved.</small>
      </footer>
    </div>
  );
}
