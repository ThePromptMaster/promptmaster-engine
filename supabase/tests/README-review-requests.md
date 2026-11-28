# Review link SQL test (L-348)

Runs `20261227000100_review_requests.sql` against a throwaway Postgres with stub tables:

```
docker run -d --name pmsqltest -e POSTGRES_PASSWORD=x -v $PWD/supabase/tests:/t -v $PWD/supabase/migrations:/m postgres:17
sleep 6
docker exec pmsqltest psql -U postgres -q -v ON_ERROR_STOP=1 -f /t/review_requests_stub.sql
docker exec pmsqltest psql -U postgres -q -v ON_ERROR_STOP=1 -f /m/20261227000100_review_requests.sql
docker exec pmsqltest psql -U postgres -v ON_ERROR_STOP=1 -f /t/review_requests_test.sql
docker rm -f pmsqltest
```

Every refused case prints `NOTICE: … ok`; an unexpected success raises `should have refused`.
