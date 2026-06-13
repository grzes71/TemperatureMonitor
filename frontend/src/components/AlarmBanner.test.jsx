import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AlarmBanner from './AlarmBanner';

describe('AlarmBanner', () => {
  it('renders nothing when active=false', () => {
    const { container } = render(
      <AlarmBanner active={false} silenced={false} onSilence={vi.fn()} />
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders banner when active=true', () => {
    render(<AlarmBanner active={true} silenced={false} onSilence={vi.fn()} />);
    expect(screen.getByText(/ALARM!/)).toBeInTheDocument();
  });

  it('shows alarm text when not silenced', () => {
    render(<AlarmBanner active={true} silenced={false} onSilence={vi.fn()} />);
    expect(screen.getByText(/Przekroczono próg temperatury/)).toBeInTheDocument();
  });

  it('shows silenced text when silenced=true', () => {
    render(<AlarmBanner active={true} silenced={true} onSilence={vi.fn()} />);
    expect(screen.getByText(/Alarm wyciszony \(maks\. 10 min\)/)).toBeInTheDocument();
  });

  it('shows "Wycisz alarm" button when not silenced', () => {
    render(<AlarmBanner active={true} silenced={false} onSilence={vi.fn()} />);
    expect(screen.getByRole('button', { name: /Wycisz alarm/ })).toBeInTheDocument();
  });

  it('hides "Wycisz alarm" button when silenced=true', () => {
    render(<AlarmBanner active={true} silenced={true} onSilence={vi.fn()} />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('calls onSilence when button is clicked', async () => {
    const onSilence = vi.fn();
    const user = userEvent.setup();
    render(<AlarmBanner active={true} silenced={false} onSilence={onSilence} />);
    await user.click(screen.getByRole('button', { name: /Wycisz alarm/ }));
    expect(onSilence).toHaveBeenCalledTimes(1);
  });
});
