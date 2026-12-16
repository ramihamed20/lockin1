# SEO 2.0 discovery and reference baseline — 2026-12-16

## Public search observations

A sample web search returned older Lock-in Help pages, including /help/what-is-lockin/, /en/help/topics/studying/ and /en/dentistry/. This confirms discovery by the sampled search service, not current Google index coverage or ranking. Broad Arabic queries about medical/dental study, sheets and past questions returned local competitors (dofaa.ly and derasa.ly). These observations are qualitative; no search-volume or ranking claims are made. Direct access to /home/, /robots.txt and /sitemap.xml was unavailable from the review browser, so no live HTTP or crawl-policy conclusion follows.

## Changes

Adjusted bilingual titles and descriptions on dentistry, medicine, universities, question banks and pricing to match student intent. Existing routes and page layouts remain unchanged. Fixed a factual discrepancy in the Customize Study guide: backend/apps/content/page_question_bank.py and frontend/src/lib/activeStudyPages.js both specify 10 pages and 30 questions per checkpoint, with 15 questions per page. The previous public guide incorrectly described 15 for each setting. The static Help limits already match the implementation.

## References reviewed

Nine of eleven distinct references opened with their intended page titles. Two PubMed links (26173288, 16719566) returned a browser challenge; indexed PubMed records confirmed the intended publication identities. No broken link was established in this sample. This is not an HTTP availability guarantee or a full claim-by-claim academic peer review.

- https://pubmed.ncbi.nlm.nih.gov/16507066/ — test-enhanced learning
- https://pubmed.ncbi.nlm.nih.gov/26173288/ — effective learning techniques (indexed record; direct browser challenge)
- https://pubmed.ncbi.nlm.nih.gov/16719566/ — distributed practice (indexed record; direct browser challenge)
- https://lsc.cornell.edu/how-to-study/studying-for-and-taking-exams/the-five-day-study-plan/
- https://lsc.cornell.edu/how-to-study/studying-for-and-taking-exams/exam-strategies-how-to-tackle-exam-questions-3/
- https://www.unesco.org/en/articles/guidance-generative-ai-education-and-research?hub=387
- https://psychology.ucsd.edu/undergraduate-program/undergraduate-resources/academic-writing-resources/effective-studying/other-learning-techniques.html
- https://lsc.cornell.edu/how-to-study/studying-for-and-taking-exams/effective-study-strategies/
- https://lsc.cornell.edu/learning-from-digital-materials/
- https://lsc.cornell.edu/how-to-study/studying-for-and-taking-exams/
- https://www.iicba.unesco.org/en/africa-education-knowledge-platform/guidance-generative-ai-education-and-research

## Measurement plan

Before deployment: export Search Console Performance data for last 28 days (queries and pages; clicks, impressions, CTR, position), Pages indexing report, submitted sitemap status and URL Inspection for /home/, /dentistry/, /medicine/, /universities/ and /study-tools/questions/ with locale equivalents. Keep private account and student information out of the export. Record baseline Lighthouse lab scores on the same runner and URLs using the manual SEO Quality Engine workflow; separately record field Core Web Vitals if available.

After approved deployment: run existing public-search-smoke and public-seo-timing scripts, inspect the same URLs, submit or refresh the sitemap if needed, rerun Lighthouse on the same configuration, and compare equivalent 28-day periods (note exam season and query mix). No indexing guarantees or automated submission of private URLs. Search Console access and actual Lighthouse measurements were unavailable in this review; no owner authorization for production mutation.
