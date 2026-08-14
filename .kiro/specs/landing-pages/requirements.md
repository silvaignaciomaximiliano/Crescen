# Requirements Document

## Introduction

This feature implements the two separate landing pages for the Crescen app — one for end-users ("Mi Balance") and one for nutritionists ("Nutricionista"). Both pages are static HTML files that share a common CSS file (`landing.css`), already created and linked via external stylesheet. The deploy pipeline (`deploy.ps1`) must be updated to copy both HTML pages and the shared CSS to the `deploy_output/` directory for Cloudflare Pages deployment.

Currently, `web/index.html` has a complete `<head>` but an empty `<body>`. The previous deployed version had all content inlined with inline styles and both tabs combined in one file. The goal is to split this into two independent pages, each using `landing.css` classes, with full body implementation matching the existing mockup content 1:1.

## Glossary

- **Landing_Page**: A static HTML marketing page served at the root of crescen.app, designed to convert visitors into app users
- **Mi_Balance_Page**: The landing page targeting end-users (athletes/fitness users) at `crescen.app/` (`index.html`)
- **Nutricionista_Page**: The landing page targeting nutritionists at `crescen.app/nutricionista` (`nutricionista.html`)
- **Landing_CSS**: The shared external stylesheet (`landing.css`) containing all visual classes for both landing pages
- **Deploy_Script**: The PowerShell script (`scripts/deploy.ps1`) that builds and deploys the project to Cloudflare Pages
- **Deploy_Output**: The `deploy_output/` directory that Cloudflare Pages serves as the production site
- **Source_Mockup**: The existing HTML content (previously in `deploy_output/index.html`) that serves as the 1:1 visual source of truth for both pages

## Requirements

### Requirement 1: Mi Balance Landing Page Body Implementation

**User Story:** As an end-user visiting crescen.app, I want to see a complete marketing landing page for the "Mi Balance" product, so that I can understand the value proposition and sign up for a trial.

#### Acceptance Criteria

1. WHEN a visitor navigates to `crescen.app/`, THE Mi_Balance_Page SHALL render the full body content matching the Source_Mockup for the "Mi Balance" tab
2. THE Mi_Balance_Page SHALL include a fixed navigation bar with the Crescen logo, navigation links, and a call-to-action button linking to `/app`
3. THE Mi_Balance_Page SHALL include a hero section with the headline "Conoce tu balance energético real", a subtitle, feature pills, CTA buttons, and a phone mockup
4. THE Mi_Balance_Page SHALL include a features section with three feature cards: "Balance en tiempo real", "Registro en 1 toque", and "Progreso semanal"
5. THE Mi_Balance_Page SHALL include a pricing section with two plan cards: "Pro" at $4.990/mes and "Pro + Coach" at $9.990/mes (marked as recommended)
6. THE Mi_Balance_Page SHALL include an FAQ section with five collapsible question-answer items
7. THE Mi_Balance_Page SHALL include a trial banner CTA and a footer with legal links
8. THE Mi_Balance_Page SHALL reference `landing.css` as an external stylesheet and use its CSS classes instead of inline styles
9. THE Mi_Balance_Page SHALL include a navigation link to the Nutricionista_Page (`/nutricionista`)

### Requirement 2: Nutricionista Marketing Landing Page

**User Story:** As a nutritionist visiting crescen.app/nutricionista, I want to see a marketing landing page explaining how Crescen helps manage patients, so that I can understand the platform and start a trial.

#### Acceptance Criteria

1. WHEN a visitor navigates to `crescen.app/nutricionista`, THE Nutricionista_Page SHALL render the full body content matching the Source_Mockup for the "Nutricionista" tab
2. THE Nutricionista_Page SHALL include a fixed navigation bar with the Crescen logo, navigation links, and a call-to-action button linking to `/app`
3. THE Nutricionista_Page SHALL include a hero section with the headline "Gestiona la nutrición de tus pacientes", a subtitle, CTA buttons, and feature pills about patient capacity and real-time adherence
4. THE Nutricionista_Page SHALL include a features section with three cards: "Panel de pacientes", "Controles nutricionales", and "Gasto calórico real"
5. THE Nutricionista_Page SHALL include a "Cómo funciona" section with 3 numbered steps: invitar pacientes, definir objetivos, monitorear adherencia
6. THE Nutricionista_Page SHALL include a pricing section with three plan cards: "Starter" ($14.990/mes), "Growth" ($29.990/mes, marked as most popular), and "Pro" ($49.990/mes)
7. THE Nutricionista_Page SHALL include an FAQ section with collapsible questions relevant to nutritionists
8. THE Nutricionista_Page SHALL include a trial banner CTA and a footer with legal links
9. THE Nutricionista_Page SHALL reference `landing.css` as an external stylesheet and use its CSS classes instead of inline styles
10. THE Nutricionista_Page SHALL include a navigation link back to the Mi_Balance_Page (`/`)

### Requirement 3: Shared CSS Usage

**User Story:** As a developer, I want both landing pages to use the shared `landing.css` file, so that styling is consistent and maintainable.

#### Acceptance Criteria

1. THE Landing_CSS SHALL be referenced via `<link rel="stylesheet" href="/landing.css">` in both the Mi_Balance_Page and the Nutricionista_Page
2. THE Mi_Balance_Page and Nutricionista_Page SHALL use CSS classes defined in Landing_CSS instead of inline `style` attributes for all structural and visual styling
3. IF a required visual element does not have a matching class in Landing_CSS, THEN THE developer SHALL add the class to Landing_CSS rather than using inline styles
4. THE Landing_CSS SHALL remain a single shared file serving both pages without page-specific conditional logic

### Requirement 4: Deploy Script Update

**User Story:** As a developer, I want the deploy script to copy both landing HTML files and the shared CSS to `deploy_output/`, so that both pages are deployed to production.

#### Acceptance Criteria

1. WHEN the Deploy_Script executes step 3 (assembling site structure), THE Deploy_Script SHALL copy `web/index.html` to `deploy_output/index.html`
2. WHEN the Deploy_Script executes step 3, THE Deploy_Script SHALL copy `web/nutricionista.html` to `deploy_output/nutricionista.html`
3. WHEN the Deploy_Script executes step 3, THE Deploy_Script SHALL copy `web/landing.css` to `deploy_output/landing.css`
4. THE Deploy_Script SHALL preserve the existing behavior for legal pages (`privacidad.html`, `terminos.html`), logo, icon, and app SPA files
5. IF `web/landing.css` does not exist, THEN THE Deploy_Script SHALL skip the copy without failing the deployment

### Requirement 5: Cross-Navigation Between Pages

**User Story:** As a visitor, I want to navigate between the Mi Balance and Nutricionista landing pages, so that I can find the information relevant to my role.

#### Acceptance Criteria

1. THE Mi_Balance_Page SHALL include a navigation element (link or pill) labeled "Nutricionista" that navigates to `/nutricionista`
2. THE Nutricionista_Page SHALL include a navigation element (link or pill) labeled "Mi balance" that navigates to `/`
3. WHEN a visitor clicks a cross-navigation link, THE browser SHALL perform a full page navigation to the target landing page (no JavaScript tab switching)

### Requirement 6: SEO and Meta Tags

**User Story:** As a marketing team member, I want each landing page to have appropriate meta tags, so that search engines index them correctly and social sharing previews are informative.

#### Acceptance Criteria

1. THE Mi_Balance_Page SHALL include an `<title>` tag, `<meta name="description">`, and Open Graph tags relevant to the end-user value proposition
2. THE Nutricionista_Page SHALL include an `<title>` tag, `<meta name="description">`, and Open Graph tags relevant to the nutritionist value proposition
3. THE Nutricionista_Page SHALL set `<meta property="og:url">` to `https://crescen.app/nutricionista`
4. WHILE both pages share the same favicon and theme-color meta tag, THE pages SHALL each include these independently in their `<head>`
