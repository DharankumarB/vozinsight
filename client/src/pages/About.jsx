import { Link } from 'react-router-dom';

export default function About() {
  return (
    <section className="about-page">
      <div className="eyebrow">ABOUT VOZINSIGHT</div>
      <h1>Analytics built for clear decisions.</h1>
      <p className="about-product-name">VOZINSIGHT</p>
      <p>Turn Data Into Decisions.</p>
      <div className="about-company">
        <img src="/vozlook-studios-logo.png" alt="" />
        <span>Created by</span>
        <h2>VozLook Studios</h2>
        <p>Imagine. Design. Build. Impact.</p>
      </div>
      <Link className="secondary-button" to="/">Back to your workspace</Link>
    </section>
  );
}
