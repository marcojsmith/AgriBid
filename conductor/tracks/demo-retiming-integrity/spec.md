# Demo retiming integrity

Retiming must preserve real and voided bid history, stable bidder numbers,
auction state, settlement timing and concurrent writes. It must process every
lot with bounded work and safely handle retries, overlapping runs and jobs
already scheduled by older code. Demo data should retain its existing behavior
where safe. Settlement and the public projection reader are outside this work;
their production settings have not been verified.
