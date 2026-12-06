import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ArrowUpRight, Search } from 'lucide-react';
import { useApi } from '../lib/api';
import { useAuth } from '../contexts/auth';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Card } from '../components/ui/card';
import { EmptyState, PageHeader, QueryState } from '../components/shared';

export function SearchPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const queryText = params.get('q') || '';
  const [text, setText] = useState(queryText);
  const query = useApi<{ label: string; description: string; link: string }[]>(
    `/search?q=${encodeURIComponent(queryText)}`,
    queryText.trim().length > 0,
  );
  const results = (query.data || []).filter(
    (result) => user?.role !== 'EMPLOYEE' || !/^\/(shifts|handovers)(?:[/?#]|$)/.test(result.link),
  );
  const search = (event: FormEvent) => {
    event.preventDefault();
    setParams({ q: text.trim() });
  };
  return (
    <>
      <PageHeader
        eyebrow="YOUR WORKSPACE"
        title="Search your station"
        description="Find transactions, tasks, announcements, and station records."
      />
      <form className="search-page-form" onSubmit={search}>
        <Search size={20} />
        <Input
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="What are you looking for?"
          aria-label="Search query"
        />
        <Button type="submit">Search</Button>
      </form>
      {queryText ? (
        <QueryState
          pending={query.isPending}
          error={query.error}
          retry={() => {
            void query.refetch();
          }}
        >
          <p className="search-result-count muted">
            {results.length} results for <strong>“{queryText}”</strong>
          </p>
          <Card className="search-results">
            {results.length ? (
              results.map((result, index) => (
                <Link to={result.link} key={`${result.link}-${index}`}>
                  <span className="search-result-icon">
                    <Search size={17} />
                  </span>
                  <div>
                    <strong>{result.label}</strong>
                    <p>{result.description}</p>
                  </div>
                  <ArrowUpRight size={17} />
                </Link>
              ))
            ) : (
              <EmptyState
                title="No results found"
                description="Try a name, transaction reference or a different keyword."
              />
            )}
          </Card>
        </QueryState>
      ) : (
        <Card>
          <EmptyState
            title="Find what you need"
            description="Search results are limited to the records you’re allowed to access."
          />
        </Card>
      )}
    </>
  );
}
