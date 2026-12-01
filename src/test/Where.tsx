import { useLocation } from "react-router-dom";

/**
 * Shows where the router is, so a test can assert a navigation.
 *
 * @returns The pathname and search in a `where` test id
 */
export function Where() {
  const location = useLocation();
  return (
    <p data-testid="where">
      {location.pathname}
      {location.search}
    </p>
  );
}
