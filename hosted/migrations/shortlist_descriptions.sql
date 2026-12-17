UPDATE midsentence_applications AS a SET job_description = j.description
FROM midsentence_jobs AS j
WHERE j.user_id = a.user_id AND j.id = a.job_id
  AND a.applied_at = '' AND a.job_description = '' AND j.description != ''
  AND NOT EXISTS (SELECT 1 FROM midsentence_job_files f WHERE f.user_id = a.user_id
    AND f.application_id = a.id AND f.kind = 'job_description');
