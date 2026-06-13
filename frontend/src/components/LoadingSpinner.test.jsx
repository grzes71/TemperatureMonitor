import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LoadingSpinner, ErrorMessage } from './LoadingSpinner';

describe('LoadingSpinner', () => {
  it('renders connecting message', () => {
    render(<LoadingSpinner />);
    expect(screen.getByText(/Łączenie z ESP8266/)).toBeInTheDocument();
  });
});

describe('ErrorMessage', () => {
  it('displays the error message text', () => {
    render(<ErrorMessage message="HTTP 503" />);
    expect(screen.getByText(/HTTP 503/)).toBeInTheDocument();
  });

  it('shows retry button when onRetry is provided', () => {
    render(<ErrorMessage message="err" onRetry={vi.fn()} />);
    expect(screen.getByRole('button', { name: /Ponów/ })).toBeInTheDocument();
  });

  it('calls onRetry when retry button is clicked', async () => {
    const onRetry = vi.fn();
    const user = userEvent.setup();
    render(<ErrorMessage message="err" onRetry={onRetry} />);
    await user.click(screen.getByRole('button', { name: /Ponów/ }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('does not show retry button when onRetry is not provided', () => {
    render(<ErrorMessage message="err" />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
