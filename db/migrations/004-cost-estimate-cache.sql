CREATE INDEX cost_estimates_calculation_idx ON cost_estimates (project_id, (context->>'calculationHash'));
