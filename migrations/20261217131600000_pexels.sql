alter table clip_candidates drop constraint clip_candidates_license_check;
alter table clip_candidates add constraint clip_candidates_license_check
  check (license_code in ('pixabay', 'pexels', 'nasa', 'pd', 'cc0', 'cc-by', 'cc-by-sa'));
