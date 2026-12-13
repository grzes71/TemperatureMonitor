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

  it('shows sensor fault reason', () => {
    render(<AlarmBanner active={true} silenced={false} reason="sensor" onSilence={vi.fn()} />);
    expect(screen.getByText(/Awaria czujnika pieca/)).toBeInTheDocument();
  });

  it('shows remaining silence time', () => {
    render(<AlarmBanner active={true} silenced={true} reason="overheat" silenceLeft={290} onSilence={vi.fn()} />);
    expect(screen.getByText(/jeszcze 5 min/)).toBeInTheDocument();
  });

  it('requires a PIN when pinRequired=true and passes it to onSilence', async () => {
    const onSilence = vi.fn();
    const user = userEvent.setup();
    render(<AlarmBanner active={true} silenced={false} pinRequired={true} onSilence={onSilence} />);
    const button = screen.getByRole('button', { name: /Wycisz alarm/ });
    expect(button).toBeDisabled();
    await user.type(screen.getByLabelText('PIN'), '1234');
    await user.click(button);
    expect(onSilence).toHaveBeenCalledWith('1234');
  });

  it('prefills the saved PIN', () => {
    render(<AlarmBanner active={true} silenced={false} pinRequired={true} savedPin="9999" onSilence={vi.fn()} />);
    expect(screen.getByLabelText('PIN')).toHaveValue('9999');
  });

  it('shows error message', () => {
    render(<AlarmBanner active={true} silenced={false} error="Błędny PIN" onSilence={vi.fn()} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Błędny PIN');
  });
});
