#include "TooltipWidget.h"

void UTooltipWidget::SetTooltipText(const FString& InText)
{
    TooltipText->SetText(FText::FromString(InText));
}
